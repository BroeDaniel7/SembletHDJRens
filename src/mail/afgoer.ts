import { tolkSvar, type ClaudeSvar } from "../claude/svar.js";
import type { Kunde, TenantConfig } from "../tenant.js";
import { kontroller, type KontrolResultat } from "./kontrol.js";
import { laesMedRegler } from "./laes.js";
import type { MailInput, Udtraek } from "./types.js";

export type Afgoerelse =
  /** Sagen må oprettes. */
  | { vej: "regel" | "claude"; udtraek: Udtraek; kontrol: KontrolResultat; fundetKunde?: Kunde }
  /** Reglerne er ikke sikre, og Claude er ikke spurgt endnu. */
  | { vej: "spoerg_claude"; aarsager: string[]; udtraek: Udtraek | null }
  | TilMenneske;

/** Opret intet, og giv et menneske besked. */
export interface TilMenneske {
  /** fejl: teknisk fejl, som nye forsøg ikke har løst. */
  vej: "manuel" | "ikke_rens" | "ny_kunde" | "fejl";
  aarsager: string[];
  udtraek: Udtraek | null;
  /** Kundens navn ifølge Claude. */
  kundeNavn?: string | null;
  /** Kunder i Minuba, det kan være. Tom, når der ingen er. */
  kandidater?: string[];
}

/** Regler først, så Claude, og ellers et menneske. `svar` er Claudes svar, når der er et, og `fundet` kunden fra Minuba, når rekvisitionen ikke er fra en på listen. */
export function afgoer(mail: MailInput, tenant: TenantConfig, svar: ClaudeSvar | null, fundet: Kunde | null = null): Afgoerelse {
  const r = laesMedRegler(mail, tenant);
  const udtraek = r.status === "laest" ? r.udtraek : null;
  const kontrol = udtraek && kontroller(udtraek, mail, tenant);
  if (udtraek && kontrol?.sikker) return { vej: "regel", udtraek, kontrol };
  if (kontrol?.ikkeRens) return { vej: "ikke_rens", aarsager: kontrol.fejl, udtraek };
  if (!svar) return { vej: "spoerg_claude", aarsager: r.status === "ingen_regel" ? [r.aarsag] : kontrol!.fejl, udtraek };

  if (svar.antalSager < 1) return { vej: "ikke_rens", aarsager: ["Der er ikke bestilt noget i mailen"], udtraek: null };
  const t = tolkSvar(svar, mail, tenant);
  const u = fundet ? { ...t.udtraek, kundeNoegle: fundet.noegle } : t.udtraek;
  const k = kontroller(u, mail, tenant, svar.erRensesag, fundet);
  if (k.sikker && !t.tvivl.length) return { vej: "claude", udtraek: u, kontrol: k, ...(fundet && { fundetKunde: fundet }) };
  const vej = k.ikkeRens ? "ikke_rens" : k.nyKunde && !t.tvivl.length ? "ny_kunde" : "manuel";
  return { vej, aarsager: [...k.fejl, ...t.tvivl], udtraek: u, kundeNavn: svar.kundeNavn };
}
