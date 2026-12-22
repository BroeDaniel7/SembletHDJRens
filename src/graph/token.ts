import { OAuthLogin, type OAuthOpsaetning } from "../oauth.js";

export const GRAPH_SCOPES = "offline_access User.Read Mail.ReadWrite.Shared Mail.Send";

export interface GraphLoginOpsaetning extends Pick<OAuthOpsaetning, "lager" | "fetch" | "nu"> {
  tenantId: string;
  clientId: string;
  clientSecret: string;
}

/** Microsoft-login på vegne af en bruger. Et refresh-token gælder i 90 dage og fornys ved hver brug. */
export class GraphLogin extends OAuthLogin {
  constructor({ tenantId, clientId, clientSecret, ...rest }: GraphLoginOpsaetning) {
    super({
      ...rest,
      tjeneste: "Microsoft",
      url: `https://login.microsoftonline.com/${encodeURIComponent(tenantId)}/oauth2/v2.0/token`,
      felter: { client_id: clientId, client_secret: clientSecret, scope: GRAPH_SCOPES },
    });
  }
}
