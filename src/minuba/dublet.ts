import type { Kunde, TenantConfig } from "../tenant.js";
import { digits } from "../mail/text.js";
import type { MinubaKlient } from "./klient.js";
import { MinubaOrdre, sammeId } from "./typer.js";

/** undefined = de aktive ordrer. En kladde står både der og under orderDraft. */
const TILSTANDE = [undefined, "orderDraft", "completed", "closed", "rejected"] as const;
/** Så langt tilbage søges der, når rekvisitionen ingen dato har. */
const DAGE_UDEN_DATO = 120;

/** Samme rekv.nr.? Kontoret skriver fx "53692 JLH" eller flere numre i feltet, så hvert tal sammenlignes for sig. */
export function sammeRekvNr(iMinuba: string | null | undefined, rekvNr: string): boolean {
  const soegt = digits(rekvNr);
  if (!soegt || !iMinuba) return false;
  return digits(iMinuba) === soegt || iMinuba.split(/\D+/).includes(soegt);
}

/** Dagen før rekvisitionen i det fulde format, Minuba kræver. */
export function soegFra(rekvDato: string | null, nu: Date): string {
  const d = rekvDato ? new Date(`${rekvDato}T00:00:00Z`) : new Date(nu);
  if (Number.isNaN(d.getTime())) throw new Error(`Ugyldig rekvisitionsdato: ${rekvDato}`);
  d.setUTCDate(d.getUTCDate() - (rekvDato ? 1 : DAGE_UDEN_DATO));
  return `${d.toISOString().slice(0, 10)}T00:00:00.000+01:00`;
}

/** Kunder med samme nummerserie, fx AB og Hedelundparken. Sagen kan være oprettet på den forkerte af dem. */
function kunderMedSammeSerie(kunde: Kunde, tenant: TenantConfig): string[] {
  return tenant.kunder.filter((k) => k.rekvMoenster === kunde.rekvMoenster).map((k) => k.minubaId);
}

/**
 * Findes rekvisitionen allerede i Minuba, også som kladde, lukket eller afvist?
 * GET Order kan ikke filtrere på kunde eller rekv.nr., så alle ordrer siden rekvisitionen hentes og filtreres her.
 */
export async function findDublet(
  klient: MinubaKlient,
  tenant: TenantConfig,
  kunde: Kunde,
  rekvNr: string,
  rekvDato: string | null,
  nu: Date = new Date(),
): Promise<MinubaOrdre | null> {
  const kundeIds = klient.tilstand === "testkunde" ? [tenant.testkunde.minubaId] : kunderMedSammeSerie(kunde, tenant);
  const updatedAfter = soegFra(rekvDato, nu);
  for (const state of TILSTANDE) {
    const ordrer = await klient.hentAlle("Order", "orders", MinubaOrdre, { state, forAllUsers: true, updatedAfter });
    const fundet = ordrer.find((o) => kundeIds.some((id) => sammeId(id, o.clientId)) && sammeRekvNr(o.reqno, rekvNr));
    if (fundet) return fundet;
  }
  return null;
}
