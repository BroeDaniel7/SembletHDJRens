// Login-flow for HDJ Spuling Agent (pilot): Daniel logger ind én gang med sin hdjke.dk-konto.
// Uden parametre: viderestiller til Microsofts login. Med ?code=: bytter koden til tokens og gemmer dem.
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2.45.4";

const TENANT = "6cb996ab-5248-411d-b5b7-3c71005fc448";
const CLIENT_ID = "ac114eb0-691d-4ed4-ad5f-5e97c8563683";
const REDIRECT = "https://vvgcutowvwwyswagznjk.supabase.co/functions/v1/m365-auth";
const SCOPES = "offline_access User.Read Mail.ReadWrite.Shared Mail.Send";
const ALLOWED = ["daniel@hdjke.dk"];

const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
const text = (t: string, s = 200) => new Response(t, { status: s, headers: { "Content-Type": "text/plain; charset=utf-8" } });

Deno.serve(async (req) => {
  const url = new URL(req.url);
  const err = url.searchParams.get("error");
  if (err) return text(`Microsoft afviste login: ${err}\n\n${url.searchParams.get("error_description") ?? ""}`, 400);

  const code = url.searchParams.get("code");
  if (!code) {
    const state = crypto.randomUUID();
    await sb.from("m365_auth_state").delete().lt("created_at", new Date(Date.now() - 3600_000).toISOString());
    const { error } = await sb.from("m365_auth_state").insert({ state });
    if (error) return text(`Kunne ikke starte login: ${error.message}`, 500);
    const auth = new URL(`https://login.microsoftonline.com/${TENANT}/oauth2/v2.0/authorize`);
    auth.search = new URLSearchParams({
      client_id: CLIENT_ID, response_type: "code", redirect_uri: REDIRECT, response_mode: "query",
      scope: SCOPES, state, login_hint: ALLOWED[0], prompt: "select_account",
    }).toString();
    return Response.redirect(auth.toString(), 302);
  }

  const state = url.searchParams.get("state") ?? "";
  const { data: st } = await sb.from("m365_auth_state").delete().eq("state", state).select().maybeSingle();
  if (!st || Date.now() - new Date(st.created_at).getTime() > 15 * 60_000) {
    return text("Ugyldigt eller udløbet login-forsøg. Åbn login-linket igen.", 400);
  }

  const secret = Deno.env.get("M365_CLIENT_SECRET");
  if (!secret) return text("M365_CLIENT_SECRET mangler i Supabase.", 500);
  const res = await fetch(`https://login.microsoftonline.com/${TENANT}/oauth2/v2.0/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: CLIENT_ID, client_secret: secret, grant_type: "authorization_code", code, redirect_uri: REDIRECT, scope: SCOPES }),
  });
  const tok = await res.json();
  if (!res.ok) return text(`Token-fejl: ${tok.error}\n\n${String(tok.error_description ?? "").split("\r\n")[0]}`, 400);

  const me = await fetch("https://graph.microsoft.com/v1.0/me?$select=userPrincipalName,mail,displayName", {
    headers: { Authorization: `Bearer ${tok.access_token}` },
  }).then((r) => r.json());
  const upn = String(me.userPrincipalName ?? me.mail ?? "").toLowerCase();
  if (!ALLOWED.includes(upn)) return text(`Logget ind som ${upn || "ukendt"}, men kun ${ALLOWED.join(", ")} må forbinde appen.`, 403);

  const { error } = await sb.from("m365_tokens").upsert({
    id: "default", upn, refresh_token: tok.refresh_token, access_token: tok.access_token,
    expires_at: new Date(Date.now() + (Number(tok.expires_in ?? 3600) - 60) * 1000).toISOString(),
    scope: tok.scope, updated_at: new Date().toISOString(),
  });
  if (error) return text(`Login lykkedes, men kunne ikke gemmes: ${error.message}`, 500);
  return text(`Forbundet som ${me.displayName} (${upn}).\n\nRettigheder: ${tok.scope}\n\nDu kan lukke vinduet og skrive "logget ind" i chatten.`);
});

