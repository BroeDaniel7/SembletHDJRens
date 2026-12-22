import { OAuthLogin, type OAuthOpsaetning } from "../oauth.js";

export const MINUBA_TOKEN_URL = "https://auth.minuba.dk/oauth2/token";

export interface MinubaLoginOpsaetning extends Pick<OAuthOpsaetning, "lager" | "fetch" | "nu"> {
  clientId: string;
  clientSecret: string;
}

export class MinubaLogin extends OAuthLogin {
  constructor({ clientId, clientSecret, ...rest }: MinubaLoginOpsaetning) {
    super({
      ...rest,
      tjeneste: "Minuba",
      url: MINUBA_TOKEN_URL,
      headers: { Authorization: `Basic ${Buffer.from(`${clientId}:${clientSecret}`).toString("base64")}` },
    });
  }
}
