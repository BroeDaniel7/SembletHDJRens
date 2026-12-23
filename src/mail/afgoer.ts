import type { ClaudeReserve, ReserveMail } from "../claude/reserve.js";
import type { TenantConfig } from "../tenant.js";
import { kontroller, type KontrolResultat } from "./kontrol.js";
import { laesMedRegler } from "./laes.js";
import type { Udtraek } from "./types.js";

export type Afgoerelse =
  /** Sagen må oprettes. */
  | { vej: "regel" | "claude"; udtraek: Udtraek; kontrol: KontrolResultat }
  /** Opret intet, og send mail om manuel behandling. */
  | { vej: "manuel" | "ikke_rens"; aarsager: string[]; udtraek: Udtraek | null; spurgtClaude: boolean };

/** Regler først, så Claude, og ellers et menneske. Kaldes én gang pr. mail, for hvert kald til Claude koster penge. */
export async function afgoer(mail: ReserveMail, tenant: TenantConfig, reserve: Pick<ClaudeReserve, "laes"> | null): Promise<Afgoerelse> {
  const r = laesMedRegler(mail.input, tenant);
  const udtraek = r.status === "laest" ? r.udtraek : null;
  const kontrol = udtraek && kontroller(udtraek, mail.input, tenant);
  if (udtraek && kontrol?.sikker) return { vej: "regel", udtraek, kontrol };
  const aarsager = kontrol ? kontrol.fejl : r.status === "ingen_regel" ? [r.aarsag] : [];
  if (kontrol?.ikkeRens) return { vej: "ikke_rens", aarsager, udtraek, spurgtClaude: false };
  if (!r.kundeKendt || !reserve) return { vej: "manuel", aarsager, udtraek, spurgtClaude: false };

  const svar = await reserve.laes(mail, tenant);
  if (svar.status === "ikke_laest") return { vej: "manuel", aarsager: [...aarsager, svar.aarsag], udtraek, spurgtClaude: true };
  const k = kontroller(svar.udtraek, mail.input, tenant);
  if (k.sikker && !svar.tvivl.length) return { vej: "claude", udtraek: svar.udtraek, kontrol: k };
  return { vej: k.ikkeRens ? "ikke_rens" : "manuel", aarsager: [...k.fejl, ...svar.tvivl], udtraek: svar.udtraek, spurgtClaude: true };
}
