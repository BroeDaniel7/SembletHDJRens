import type { TenantConfig } from "../tenant.js";

const norm = (s: string) => s.toLowerCase();

/** Starter et ord i teksten med dette ord? Korte ord (højst 3 bogstaver) skal stå alene, så "kv" ikke rammer "kvarter". */
function harOrd(tekst: string, ord: string): boolean {
  const esc = ord.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const slut = ord.length <= 3 ? "($|[^a-zæøå])" : "";
  return new RegExp(`(^|[^a-zæøå])${esc}${slut}`, "i").test(tekst);
}

/** Er det en rense- eller spulesag? true, false eller null (uvist). */
export function erRens(tekst: string, tenant: TenantConfig): boolean | null {
  const t = norm(tekst);
  const rens = tenant.rensOrd.some((o) => harOrd(t, o));
  const ikke = tenant.ikkeRensOrd.some((o) => harOrd(t, o));
  if (ikke && !rens) return false;
  if (rens && !ikke) return true;
  return null;
}

/** Forslag til ordretype efter reglerne i agent-viden afsnit 8. Montøren kan rette den. */
export function foreslaaOrdretype(tekst: string, tenant: TenantConfig): { navn: string; id: string } {
  const t = norm(tekst);
  const hit = tenant.ordretyper.find((ot) => ot.ord.some((o) => harOrd(t, o)));
  const std = tenant.ordretyper.find((ot) => ot.navn === tenant.standardOrdretype)!;
  return { navn: (hit ?? std).navn, id: (hit ?? std).id };
}

export const erOpfoelgning = (tekst: string) => /\b(stadig|igen|gentag)/i.test(tekst);
export const erAkut = (tekst: string) => /\b(akut|haster|straks|hurtigst muligt)/i.test(tekst);
