import type { TenantConfig } from "../tenant.js";
import { erBillede, type MailInput, type Udtraek } from "./types.js";
import { kundeFraFakturaTil, kundeFraIndhold } from "./kunde.js";
import { laesAB } from "./rules/ab.js";
import { erBarfoed, laesBarfoed } from "./rules/barfoed.js";
import { laesFAB } from "./rules/fab.js";
import { laesSAB } from "./rules/sab.js";

export type LaesResultat = { status: "laest"; udtraek: Udtraek } | { status: "ingen_regel"; aarsag: string };

/** Formatet ses på selve rekvisitionen. */
const erAB = (t: string) => t.includes("Faktura skal stiles:") && t.includes("Adresse for arbejdets") && t.includes("Arbejde der ønskes udført");
const erFAB = (t: string) => /Rekvisition\s+\S\s+Drift\s+\S\s+Nr\. \d/.test(t) && t.includes("Til udførelse/levering:") && t.includes("Leveringsadresse:");
const erSAB = (t: string) => /Ordrenr R\d/.test(t) && t.includes("Ordrelinje 1 :");

/** Lag 1: faste regler pr. format. Kender reglerne ikke formatet, går mailen videre (Claude-reserve eller manuel behandling). */
export function laesMedRegler(mail: MailInput, tenant: TenantConfig): LaesResultat {
  const ingen = (aarsag: string): LaesResultat => ({ status: "ingen_regel", aarsag });
  const fund = kundeFraIndhold(mail, tenant);
  const pdfer = mail.attachments.filter((a) => a.contentType === "application/pdf");
  const kendte = pdfer.filter((a) => a.text && (erAB(a.text) || erFAB(a.text)));
  const sab = erSAB(mail.body);
  const barfoed = mail.attachments.some((a) => erBillede(a) && a.text && erBarfoed(a.text));
  if (!kendte.length && !sab && !barfoed) {
    if (!fund) return ingen("Kan ikke se, hvem kunden er, ud fra rekvisitionen eller afsenderen");
    if (!fund.kunde.format) return ingen(`Der er endnu ingen faste regler for ${fund.kunde.navn}`);
    return ingen(`Mailen ligner ikke de rekvisitioner, appen kender fra ${fund.kunde.navn}`);
  }
  // Flere PDF'er kan være flere sager. Reglerne læser kun én, så den anden ville blive glemt.
  if (kendte.length && pdfer.length > 1) return ingen(`Mailen har ${pdfer.length} PDF'er`);
  if ((kendte.length && sab) || (barfoed && (pdfer.length || sab))) return ingen("Mailen har to forskellige rekvisitioner");

  const tekst = kendte[0]?.text;
  const b = barfoed ? laesBarfoed(mail, tenant) : null;
  if (typeof b === "string") return ingen(b);
  const u = b ?? (!tekst ? laesSAB(mail.body) : erAB(tekst) ? laesAB(tekst) : laesFAB(tekst));
  const kunde = u.format === "AB" ? kundeFraFakturaTil(u.fakturaTil, tenant) : (fund?.kunde ?? null);
  if (kunde && kunde.format !== u.format) return ingen(`Der er endnu ingen faste regler for ${kunde.navn}`);
  u.kundeNoegle = kunde?.noegle ?? null;
  return { status: "laest", udtraek: u };
}
