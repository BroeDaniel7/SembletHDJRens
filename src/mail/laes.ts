import type { TenantConfig } from "../tenant.js";
import type { MailInput, Udtraek } from "./types.js";
import { kundeFraAfsender, kundeFraFakturaTil, oprindeligAfsender } from "./kunde.js";
import { laesAB } from "./rules/ab.js";
import { laesFAB } from "./rules/fab.js";
import { laesSAB } from "./rules/sab.js";

export type LaesResultat =
  | { status: "laest"; udtraek: Udtraek; afsender: string; kundeKendt: true }
  | { status: "ingen_regel"; afsender: string; aarsag: string; kundeKendt: boolean };

/** Lag 1: faste regler pr. format. Kender reglerne ikke formatet, går mailen videre (Claude-reserve eller manuel behandling). */
export function laesMedRegler(mail: MailInput, tenant: TenantConfig): LaesResultat {
  const afsender = oprindeligAfsender(mail, tenant);
  const kunde = kundeFraAfsender(afsender, tenant);
  if (!kunde) return { status: "ingen_regel", afsender, aarsag: `Kan ikke se, hvem kunden er: afsenderen (${afsender}) er ikke på kundelisten`, kundeKendt: false };
  if (!kunde.format) return { status: "ingen_regel", afsender, aarsag: `Der er endnu ingen faste regler for ${kunde.navn}`, kundeKendt: true };

  const pdfer = mail.attachments.filter((a) => a.contentType === "application/pdf");
  // Flere PDF'er kan være flere sager. Reglerne læser kun én, så den anden ville blive glemt.
  if (kunde.format !== "SAB" && pdfer.length > 1) return { status: "ingen_regel", afsender, aarsag: `Mailen fra ${kunde.navn} har ${pdfer.length} PDF'er`, kundeKendt: true };
  const pdfTekst = pdfer[0]?.text;
  let u: Udtraek;
  if (kunde.format === "SAB") u = laesSAB(mail.body);
  else if (!pdfTekst) return { status: "ingen_regel", afsender, aarsag: `Mailen fra ${kunde.navn} har ingen rekvisition som PDF med tekst`, kundeKendt: true };
  else if (kunde.format === "AB") u = laesAB(pdfTekst);
  else u = laesFAB(pdfTekst);

  const viaFaktura = kunde.format === "AB" ? kundeFraFakturaTil(u.fakturaTil, tenant) : null;
  u.kundeNoegle = (viaFaktura ?? kunde).noegle;
  return { status: "laest", udtraek: u, afsender, kundeKendt: true };
}
