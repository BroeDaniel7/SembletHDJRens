// Microsoft Graph for HDJ Spuling Agent (pilot). Kræver header x-archive-key. Kun til test; drift kører på KVM 2.
// body: {"action": "test-secret" | "test-read" | "list" | "mark-move" | "send-test", ...}
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2.45.4";

const TENANT = "6cb996ab-5248-411d-b5b7-3c71005fc448";
const CLIENT_ID = "ac114eb0-691d-4ed4-ad5f-5e97c8563683";
const SCOPES = "offline_access User.Read Mail.ReadWrite.Shared Mail.Send";
const MAILBOX = "spuling@hdjke.dk";
const TEST_RECIPIENTS = ["daniel@hdjke.dk"];
const TOKEN_URL = `https://login.microsoftonline.com/${TENANT}/oauth2/v2.0/token`;
const GRAPH = "https://graph.microsoft.com/v1.0";

const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
const json = (d: unknown, s = 200) => new Response(JSON.stringify(d, null, 2), { status: s, headers: { "Content-Type": "application/json; charset=utf-8" } });

async function authorized(req: Request) {
  const given = req.headers.get("x-archive-key");
  if (!given) return false;
  const envKey = Deno.env.get("ARCHIVE_TRIGGER_KEY");
  if (envKey && given === envKey) return true;
  const { data } = await sb.from("minuba_internal").select("trigger_key").eq("id", "default").maybeSingle();
  return !!data?.trigger_key && given === data.trigger_key;
}

function secret() {
  const s = Deno.env.get("M365_CLIENT_SECRET");
  if (!s) throw new Error("M365_CLIENT_SECRET mangler");
  return s;
}

async function getAccessToken(): Promise<string> {
  const { data: row } = await sb.from("m365_tokens").select("*").eq("id", "default").maybeSingle();
  if (!row?.refresh_token) throw new Error("Ikke logget ind: åbn login-linket");
  if (row.access_token && row.expires_at && new Date(row.expires_at).getTime() > Date.now() + 60_000) return row.access_token;
  const res = await fetch(TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: CLIENT_ID, client_secret: secret(), grant_type: "refresh_token", refresh_token: row.refresh_token, scope: SCOPES }),
  });
  const tok = await res.json();
  if (!res.ok) throw new Error(`Token-fornyelse fejlede: ${tok.error} ${String(tok.error_description ?? "").split("\r\n")[0]}`);
  await sb.from("m365_tokens").update({
    access_token: tok.access_token, refresh_token: tok.refresh_token ?? row.refresh_token, scope: tok.scope,
    expires_at: new Date(Date.now() + (Number(tok.expires_in ?? 3600) - 60) * 1000).toISOString(), updated_at: new Date().toISOString(),
  }).eq("id", "default");
  return tok.access_token;
}

async function graph(token: string, method: string, path: string, body?: unknown) {
  const r = await fetch(`${GRAPH}${path}`, {
    method,
    headers: { Authorization: `Bearer ${token}`, ...(body ? { "Content-Type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await r.text();
  let data: any = text; try { data = text ? JSON.parse(text) : null; } catch { /* */ }
  return { status: r.status, data };
}

async function folderId(token: string, name: string): Promise<string> {
  if (name.toLowerCase() === "inbox") return "inbox";
  const r = await graph(token, "GET", `/users/${MAILBOX}/mailFolders?$top=100&$select=id,displayName`);
  if (r.status !== 200) throw new Error(`Kunne ikke hente mapper (${r.status})`);
  const hits = r.data.value.filter((f: any) => f.displayName === name);
  if (hits.length !== 1) throw new Error(`Fandt ${hits.length} mapper med navnet ${name} i roden af ${MAILBOX}`);
  return hits[0].id;
}

const slim = (m: any) => ({ id: m.id, subject: m.subject, from: m.from?.emailAddress?.address, received: m.receivedDateTime, isRead: m.isRead, hasAttachments: m.hasAttachments });

Deno.serve(async (req) => {
  if (!(await authorized(req))) return json({ error: "Ikke tilladt" }, 403);
  let body: any = {};
  try { body = await req.json(); } catch { /* */ }
  try {
    if (body.action === "test-secret") {
      const res = await fetch(TOKEN_URL, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ client_id: CLIENT_ID, client_secret: secret(), grant_type: "client_credentials", scope: "https://graph.microsoft.com/.default" }),
      });
      const t = await res.json();
      return json({ ok: res.ok, status: res.status, error: t.error ?? null, codes: t.error_codes ?? null, description: t.error_description ? String(t.error_description).split("\r\n")[0] : null });
    }
    const token = await getAccessToken();
    if (body.action === "test-read") {
      const me = await graph(token, "GET", "/me?$select=userPrincipalName");
      const folders = await graph(token, "GET", `/users/${MAILBOX}/mailFolders?$top=50&$select=id,displayName,totalItemCount,unreadItemCount`);
      const inbox = await graph(token, "GET", `/users/${MAILBOX}/mailFolders/inbox/messages?$top=10&$select=id,subject,from,receivedDateTime,isRead,hasAttachments`);
      return json({ me: me.data?.userPrincipalName ?? me.data, folders: folders.status === 200 ? folders.data.value : folders, inbox: inbox.status === 200 ? inbox.data.value.map(slim) : inbox });
    }
    if (body.action === "list") {
      const fid = await folderId(token, String(body.folder ?? "inbox"));
      const r = await graph(token, "GET", `/users/${MAILBOX}/mailFolders/${fid}/messages?$top=20&$select=id,subject,from,receivedDateTime,isRead,hasAttachments`);
      return json({ status: r.status, messages: r.status === 200 ? r.data.value.map(slim) : r.data });
    }
    if (body.action === "mark-move") {
      if (!body.messageId) return json({ error: "messageId mangler" }, 400);
      const fid = await folderId(token, String(body.folder ?? "Behandlet"));
      const p = await graph(token, "PATCH", `/users/${MAILBOX}/messages/${body.messageId}`, { isRead: body.isRead !== false });
      if (p.status !== 200) return json({ step: "mark", status: p.status, data: p.data }, 502);
      const m = await graph(token, "POST", `/users/${MAILBOX}/messages/${body.messageId}/move`, { destinationId: fid });
      return json({ step: "move", status: m.status, message: m.status === 201 ? slim(m.data) : m.data });
    }
    if (body.action === "send-test") {
      const to = String(body.to ?? TEST_RECIPIENTS[0]).toLowerCase();
      if (!TEST_RECIPIENTS.includes(to)) return json({ error: `Testmails må kun sendes til ${TEST_RECIPIENTS.join(", ")}` }, 400);
      const r = await graph(token, "POST", "/me/sendMail", {
        message: {
          subject: String(body.subject ?? "TEST: Ny rensesag fra HDJ Spuling Agent"),
          body: { contentType: "Text", content: String(body.text ?? "Testmail fra HDJ Spuling Agent (pilot). Kan slettes.") },
          toRecipients: [{ emailAddress: { address: to } }],
        },
        saveToSentItems: true,
      });
      return json({ status: r.status, ok: r.status === 202, data: r.data });
    }
    return json({ error: "Ukendt action" }, 400);
  } catch (e) {
    return json({ error: (e as Error).message }, 500);
  }
});

