import type { TenantConfig } from "../tenant.js";
import type { MinubaKlient } from "./klient.js";
import { MinubaBruger, sammeId } from "./typer.js";

/** Mailadressen til en bruger i kundeopsætningen: den faste adresse derfra, ellers den i Minuba. */
export async function brugerMail(klient: MinubaKlient, tenant: TenantConfig, navn: string): Promise<string> {
  const bruger = tenant.brugere[navn];
  if (!bruger) throw new Error(`Brugeren "${navn}" findes ikke i kundeopsætningen`);
  if (bruger.mail) return bruger.mail;
  const alle = await klient.hentAlle("User", "users", MinubaBruger);
  const mail = alle.find((b) => sammeId(b.id, bruger.minubaId) && !b.deleted)?.email?.trim();
  if (!mail) throw new Error(`Brugeren "${navn}" har ingen mailadresse i Minuba`);
  return mail;
}
