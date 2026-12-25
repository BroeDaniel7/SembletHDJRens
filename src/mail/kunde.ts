import type { Kunde, TenantConfig } from "../tenant.js";
import { erBillede, type MailInput } from "./types.js";
import { mailAdresse } from "./text.js";

/**
 * Den rigtige afsender. Videresender en medarbejder hos kunden af platformen (fx Jesper fra hdjke.dk) mailen,
 * gælder den oprindelige afsender i den citerede header ("Fra:" eller "From:").
 */
export function oprindeligAfsender(mail: MailInput, tenant: TenantConfig): string {
  const fra = mailAdresse(mail.from);
  const egen = (a: string) => tenant.egneDomaener.some((d) => a.endsWith(`@${d}`)) || tenant.videresendere.includes(a);
  if (!egen(fra)) return fra;
  for (const m of mail.body.matchAll(/^\s*(?:Fra|From):\s*(.+)$/gim)) {
    const adr = /([\w.+-]+@[\w.-]+\.\w+)/.exec(m[1]!)?.[1]?.toLowerCase();
    if (adr && !egen(adr)) return adr;
  }
  return fra;
}

/** Hører afsenderen til kunden? Afgør aldrig kunden alene, når rekvisitionen siger noget andet. */
export function kundeFraAfsender(afsender: string, tenant: TenantConfig): Kunde | null {
  const a = afsender.toLowerCase();
  return (
    tenant.kunder.find((k) => k.afsendere.some((s) => (s.startsWith("@") ? a.endsWith(s.toLowerCase()) : a === s.toLowerCase()))) ?? null
  );
}

const harKendetegn = (tekst: string, k: Kunde): boolean => {
  const t = tekst.toLowerCase().replace(/\s+/g, " ");
  return k.kendetegn.some((x) => new RegExp(`(?<![a-zæøå0-9])${x.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![a-zæøå0-9])`).test(t));
};

/** Emne, mailtekst og teksten i alle filer. */
export const alTekst = (mail: MailInput): string => [mail.subject, mail.body, ...mail.attachments.map((a) => a.text ?? "")].join("\n");

/** Er der spor af en kunde på listen, også når det ikke kan afgøres hvilken? */
export const naevnerKendtKunde = (mail: MailInput, tenant: TenantConfig): boolean =>
  tenant.kunder.some((k) => harKendetegn(alTekst(mail), k)) || kundeFraAfsender(oprindeligAfsender(mail, tenant), tenant) !== null;

/** Navnet på den rigtige afsender, som det står i mailen eller i den citerede header. */
export function afsenderNavn(mail: MailInput, tenant: TenantConfig): string | null {
  const adresse = oprindeligAfsender(mail, tenant);
  const linje = [mail.from, ...(mail.body.match(/^\s*(?:Fra|From):.+$/gim) ?? [])].find((l) => l.toLowerCase().includes(adresse));
  const navn = /^(?:\s*(?:Fra|From):)?\s*"?([^"<[]*[^"<[\s])"?\s*[<[]/i.exec(linje ?? "")?.[1];
  return navn && !navn.includes("@") ? navn : null;
}

export interface KundeFund {
  kunde: Kunde;
  kilde: "fil" | "tekst" | "afsender";
}

/**
 * Hvem er kunden? Rekvisitionen afgør det, for kundens folk kan sende fra en hvilken som helst adresse (Daniel, 23. december 2026).
 * Først vedhæftningerne, så emne og mailtekst, og kun når de intet viser, afsenderen. Peger et trin på flere kunder, er svaret ukendt.
 */
export function kundeFraIndhold(mail: MailInput, tenant: TenantConfig): KundeFund | null {
  const kilder = [
    ["fil", mail.attachments.filter((a) => !erBillede(a)).map((a) => a.text ?? "").join("\n")],
    ["tekst", alTekst({ ...mail, attachments: mail.attachments.filter(erBillede) })],
  ] as const;
  for (const [kilde, tekst] of kilder) {
    const fundet = tenant.kunder.filter((k) => harKendetegn(tekst, k));
    if (fundet.length) return fundet.length === 1 ? { kunde: fundet[0]!, kilde } : null;
  }
  const kunde = kundeFraAfsender(oprindeligAfsender(mail, tenant), tenant);
  return kunde && { kunde, kilde: "afsender" };
}

/** Kan navnet, som Claude har læst, være kunden? */
export function navnPasser(navn: string, kunde: Kunde): boolean {
  const norm = (s: string) => s.toLowerCase().replace(/[^a-zæøå0-9]/g, "");
  const [n, k] = [norm(navn), norm(kunde.navn)];
  return n === kunde.noegle || harKendetegn(navn, kunde) || (n.length >= 5 && (k.includes(n) || n.includes(k)));
}

/** Ved AB vinder "Faktura skal stiles" over brevhovedet: AB administrerer andre foreninger. */
export function kundeFraFakturaTil(fakturaTil: string | null, tenant: TenantConfig): Kunde | null {
  if (!fakturaTil) return null;
  const f = fakturaTil.toUpperCase();
  return tenant.kunder.find((k) => k.fakturaTilIndeholder && f.includes(k.fakturaTilIndeholder.toUpperCase())) ?? null;
}
