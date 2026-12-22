import { FilTokenLager, MinubaLogin } from "./token.js";
import { MinubaKlient, type SkriveLog, type SkriveTilstand } from "./klient.js";

export { opretSag, faerdiggoerSag, ordreLink, HalvfaerdigSag, type SagInput, type SagResultat } from "./sag.js";
export { brugerMail } from "./brugere.js";
export { MinubaFejl, MinubaKlient, type Fil, type SkriveLog, type SkriveTilstand } from "./klient.js";
export { MinubaLoginFejl } from "./token.js";

/** Klient ud fra miljøvariablerne i .env. Er tilstanden ikke valgt, sendes ingen skrivekald. */
export function minubaFraMiljoe(
  env: NodeJS.ProcessEnv,
  tilstand: SkriveTilstand = "toer",
  log: (linje: SkriveLog) => void = (l) => console.log(JSON.stringify({ minuba: l })),
): MinubaKlient {
  const kraev = (navn: string) => {
    const v = env[navn]?.trim();
    if (!v) throw new Error(`${navn} mangler i .env`);
    return v;
  };
  const lager = new FilTokenLager(env.MINUBA_TOKEN_FILE?.trim() || ".tokens/minuba-refresh-token", env.MINUBA_REFRESH_TOKEN);
  const login = new MinubaLogin({ clientId: kraev("MINUBA_CLIENT_ID"), clientSecret: kraev("MINUBA_CLIENT_SECRET"), lager });
  return new MinubaKlient({ login, tilstand, log });
}
