import type { Kunde, TenantConfig } from "../tenant.js";
import type { MailInput } from "./types.js";
import { mailAdresse } from "./text.js";

/**
 * Den rigtige afsender. Videresender en medarbejder hos kunden af platformen (fx Jesper fra hdjke.dk) mailen,
 * gælder den oprindelige afsender i den citerede header ("Fra:" eller "From:").
 */
export function oprindeligAfsender(mail: MailInput, tenant: TenantConfig): string {
  const fra = mailAdresse(mail.from);
  const egen = tenant.egneDomaener.some((d) => fra.endsWith(`@${d}`));
  if (!egen) return fra;
  for (const m of mail.body.matchAll(/^\s*(?:Fra|From):\s*(.+)$/gim)) {
    const adr = /([\w.+-]+@[\w.-]+\.\w+)/.exec(m[1]!)?.[1]?.toLowerCase();
    if (adr && !tenant.egneDomaener.some((d) => adr.endsWith(`@${d}`))) return adr;
  }
  return fra;
}

/** Kunden ud fra afsenderen og den faste kundeliste. Minubas API kan ikke søge kunder på navn. */
export function kundeFraAfsender(afsender: string, tenant: TenantConfig): Kunde | null {
  const a = afsender.toLowerCase();
  return (
    tenant.kunder.find((k) => k.afsendere.some((s) => (s.startsWith("@") ? a.endsWith(s.toLowerCase()) : a === s.toLowerCase()))) ?? null
  );
}

/** Ved AB vinder "Faktura skal stiles" over brevhovedet: AB administrerer andre foreninger. */
export function kundeFraFakturaTil(fakturaTil: string | null, tenant: TenantConfig): Kunde | null {
  if (!fakturaTil) return null;
  const f = fakturaTil.toUpperCase();
  return tenant.kunder.find((k) => k.fakturaTilIndeholder && f.includes(k.fakturaTilIndeholder.toUpperCase())) ?? null;
}
