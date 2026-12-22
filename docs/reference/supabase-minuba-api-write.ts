// Skrivende gennemstilling til Minubas API med hvidliste og log.
// POST body: {"source": "test", "dryRun": false, "calls": [{"method": "POST", "path": "Order", "params": {...}, "files": [{"name": "a.pdf", "contentType": "application/pdf", "base64": "..."}]}]}
// Header: x-archive-key. Hvert kald logges i public.minuba_write_log (uden filindhold).
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2.45.4";

const API = "https://app.minuba.dk/api/1";
const TOKEN_URL = "https://auth.minuba.dk/oauth2/token";
const supabase = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
const json = (d: unknown, s = 200) => new Response(JSON.stringify(d, null, 2), { status: s, headers: { "Content-Type": "application/json; charset=utf-8" } });

// Kun disse kombinationer af metode og endpoint er tilladt.
const ALLOWED: Record<string, string[]> = {
  POST: ["Client", "Address", "Order", "Order/Approve", "Order/State", "Order/User", "ExpenseLine", "Note", "File"],
  PUT: ["Order", "Address", "Client"],
  DELETE: ["Order", "Order/User", "Address", "Client", "ExpenseLine"],
};

async function authorized(req: Request) {
  const given = req.headers.get("x-archive-key");
  if (!given) return false;
  const envKey = Deno.env.get("ARCHIVE_TRIGGER_KEY");
  if (envKey && given === envKey) return true;
  const { data } = await supabase.from("minuba_internal").select("trigger_key").eq("id", "default").maybeSingle();
  return !!data?.trigger_key && given === data.trigger_key;
}

async function getAccessToken(): Promise<string> {
  const { data: row } = await supabase.from("minuba_tokens").select("*").eq("id", "default").maybeSingle();
  if (!row) throw new Error("Ingen Minuba-forbindelse");
  if (row.access_token && row.expires_at && new Date(row.expires_at).getTime() > Date.now() + 60_000) return row.access_token;
  const res = await fetch(TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded", Authorization: "Basic " + btoa(`${Deno.env.get("MINUBA_CLIENT_ID")}:${Deno.env.get("MINUBA_CLIENT_SECRET")}`) },
    body: new URLSearchParams({ grant_type: "refresh_token", refresh_token: row.refresh_token }),
  });
  if (!res.ok) throw new Error(`Token-fornyelse fejlede (${res.status})`);
  const tok = await res.json();
  await supabase.from("minuba_tokens").update({
    access_token: tok.access_token, refresh_token: tok.refresh_token ?? row.refresh_token,
    expires_at: new Date(Date.now() + (Number(tok.expires_in ?? 3600) - 60) * 1000).toISOString(), updated_at: new Date().toISOString(),
  }).eq("id", "default");
  return tok.access_token;
}

function toParams(params: Record<string, unknown> | undefined) {
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(params ?? {})) {
    if (v === undefined || v === null) continue;
    if (Array.isArray(v)) v.forEach((x) => qs.append(k, String(x)));
    else qs.set(k, String(v));
  }
  return qs;
}

function b64ToBytes(b64: string) {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

Deno.serve(async (req) => {
  if (!(await authorized(req))) return json({ error: "Ikke tilladt" }, 403);
  let body: any = {};
  try { body = await req.json(); } catch { /* */ }
  const calls: any[] = Array.isArray(body.calls) ? body.calls : [body];
  const dryRun = body.dryRun === true;
  const source = typeof body.source === "string" ? body.source : "manual";
  const out: any[] = [];
  try {
    const token = dryRun ? "" : await getAccessToken();
    for (const c of calls) {
      const method = String(c.method ?? "POST").toUpperCase();
      const path = String(c.path ?? "");
      if (!ALLOWED[method]?.includes(path)) { out.push({ method, path, error: "Ikke tilladt metode/endpoint" }); continue; }
      const files: any[] = Array.isArray(c.files) ? c.files : [];
      const logParams = { ...(c.params ?? {}), ...(files.length ? { _files: files.map((f) => ({ name: f.name, contentType: f.contentType, base64Length: String(f.base64 ?? "").length })) } : {}) };
      const qs = toParams(c.params);
      if (dryRun) {
        await supabase.from("minuba_write_log").insert({ source, method, path, params: logParams, dry_run: true });
        out.push({ method, path, dryRun: true, form: qs.toString(), files: files.map((f) => f.name) });
        continue;
      }
      const init: RequestInit = { method, headers: { Authorization: `Bearer ${token}`, Accept: "application/json" } };
      let url = `${API}/${path}`;
      if (method === "DELETE") url += `?${qs}`;
      else if (files.length) {
        // multipart/form-data: fetch saetter selv boundary
        const fd = new FormData();
        for (const [k, v] of qs.entries()) fd.append(k, v);
        files.forEach((f, i) => fd.append(`file${i + 1}`, new Blob([b64ToBytes(String(f.base64 ?? ""))], { type: f.contentType ?? "application/octet-stream" }), f.name ?? `fil${i + 1}`));
        init.body = fd;
      } else {
        (init.headers as Record<string, string>)["Content-Type"] = "application/x-www-form-urlencoded";
        init.body = qs.toString();
      }
      const res = await fetch(url, init);
      const text = await res.text();
      let data: any = text; try { data = JSON.parse(text); } catch { /* */ }
      await supabase.from("minuba_write_log").insert({ source, method, path, params: logParams, status: res.status, response: typeof data === "string" ? { text: data.slice(0, 4000) } : data });
      out.push({ method, path, status: res.status, data });
      if (!res.ok || (data && data.success === false) || (data && data.success === "false")) break; // stop ved fejl
    }
    return json(out);
  } catch (e) { return json({ error: (e as Error).message, results: out }, 500); }
});

