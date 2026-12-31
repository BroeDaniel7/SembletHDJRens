import { kraevMiljoe } from "../miljoe.js";
import { FilTokenLager } from "../oauth.js";
import type { TenantConfig } from "../tenant.js";
import { GraphKlient, type GraphLog, type GraphTilstand } from "./klient.js";
import { GraphLogin } from "./token.js";

export { GraphFejl, GraphKlient, type GraphLog, type GraphTilstand } from "./klient.js";
export { hentMails, markerBehandlet, type HentetMail } from "./postkasse.js";
export { sendMail, type NyMail } from "./send.js";
export { nySagMail, type NySag } from "./besked.js";
export { manuelMail, type ManuelSag } from "./manuel.js";

/** Klient ud fra miljøvariablerne i .env. Er tilstanden ikke valgt, ændres og sendes intet. */
export function graphFraMiljoe(
  env: NodeJS.ProcessEnv,
  tenant: TenantConfig,
  tilstand: GraphTilstand = "laes",
  log: (linje: GraphLog) => void = (l) => console.log(JSON.stringify({ graph: l })),
): GraphKlient {
  const lager = new FilTokenLager(env.M365_TOKEN_FILE?.trim() || ".tokens/m365-refresh-token", env.M365_REFRESH_TOKEN, "M365_REFRESH_TOKEN");
  const login = new GraphLogin({
    tenantId: kraevMiljoe(env, "M365_TENANT_ID"),
    clientId: kraevMiljoe(env, "M365_CLIENT_ID"),
    clientSecret: kraevMiljoe(env, "M365_CLIENT_SECRET"),
    lager,
  });
  return new GraphKlient({ login, postkasse: kraevMiljoe(env, "M365_MAILBOX"), egneDomaener: tenant.egneDomaener, tilstand, log });
}
