import { kraevMiljoe } from "../miljoe.js";
import { FilTokenLager } from "../oauth.js";
import { MinubaLogin } from "./token.js";
import { MinubaKlient, type SkriveLog, type SkriveTilstand } from "./klient.js";

export { opretSag, faerdiggoerSag, ordreLink, HalvfaerdigSag, type SagInput, type SagResultat } from "./sag.js";
export { findKunde, hentKunder, kunderITekst, soegenavn, type KundeOpslag } from "./kunder.js";
export { brugerMail } from "./brugere.js";
export { MinubaFejl, MinubaKlient, type SkriveLog, type SkriveTilstand } from "./klient.js";

/** Klient ud fra miljøvariablerne i .env. Er tilstanden ikke valgt, sendes ingen skrivekald. */
export function minubaFraMiljoe(
  env: NodeJS.ProcessEnv,
  tilstand: SkriveTilstand = "toer",
  log: (linje: SkriveLog) => void = (l) => console.log(JSON.stringify({ minuba: l })),
): MinubaKlient {
  const lager = new FilTokenLager(env.MINUBA_TOKEN_FILE?.trim() || ".tokens/minuba-refresh-token", env.MINUBA_REFRESH_TOKEN, "MINUBA_REFRESH_TOKEN");
  const login = new MinubaLogin({ clientId: kraevMiljoe(env, "MINUBA_CLIENT_ID"), clientSecret: kraevMiljoe(env, "MINUBA_CLIENT_SECRET"), lager });
  return new MinubaKlient({ login, tilstand, log });
}
