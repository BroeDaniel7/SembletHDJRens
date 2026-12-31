import type { Kunde, TenantConfig } from "../tenant.js";
import type { Adresse } from "../mail/types.js";
import { digits } from "../mail/text.js";
import { adresseNoegle, gadelinje } from "./adresse.js";
import type { MinubaKlient } from "./klient.js";
import { MinubaOrdre, sammeId } from "./typer.js";

/** undefined = de aktive ordrer. En kladde står både der og under orderDraft. */
const TILSTANDE = [undefined, "orderDraft", "completed", "closed", "rejected"] as const;
/** Så langt tilbage søges der, når rekvisitionen ingen dato har. */
const DAGE_UDEN_DATO = 120;
/** Så langt tilbage søges der på adressen, når rekvisitionen intet nummer har. */
const DAGE_UDEN_NUMMER = 14;

/** Testsager får dette foran overskriften. HDJ's egne overskrifter er en adresse eller en dato. */
export const TEST_FORAN = "TEST ";

/**
 * En testsag på en rigtig kunde må aldrig stoppe den rigtige sag, og en afvist testsag må gerne prøves igen.
 * På testkunden er alle sager test, så dér tæller de med.
 */
function taeller(o: MinubaOrdre, state: string | undefined, klient: MinubaKlient): boolean {
  if (klient.tilstand === "testkunde" || !erTestsag(o)) return true;
  return klient.tilstand === "test" && state !== "rejected";
}
export const erTestsag = (o: Pick<MinubaOrdre, "name">): boolean => (o.name ?? "").startsWith(TEST_FORAN);

/** Appens egen testsag går forud for kontorets sag, så et nyt forsøg finder den, det selv har oprettet. */
const vaelg = (fundne: MinubaOrdre[]): MinubaOrdre | null => fundne.find(erTestsag) ?? fundne[0] ?? null;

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
  return [kunde.minubaId, ...tenant.kunder.filter((k) => k.rekvMoenster === kunde.rekvMoenster).map((k) => k.minubaId)];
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
  const fundne: MinubaOrdre[] = [];
  for (const state of TILSTANDE) {
    const ordrer = await klient.hentAlle("Order", "orders", MinubaOrdre, { state, forAllUsers: true, updatedAfter });
    fundne.push(...ordrer.filter((o) => taeller(o, state, klient) && kundeIds.some((id) => sammeId(id, o.clientId)) && sammeRekvNr(o.reqno, rekvNr)));
    if (fundne.length && klient.tilstand !== "test") break;
  }
  return vaelg(fundne);
}

/** Samme vej og husnummer. Etagen tæller kun, når den står på begge. */
export function sammeSted(a: string | null, b: string | null): boolean {
  if (!a || !b) return false;
  const [x, y] = [a.split("|"), b.split("|")];
  return x.slice(0, 3).join("|") === y.slice(0, 3).join("|") && (!x[3] || !y[3] || x[3] === y[3]);
}

/** Uden rekv.nr.: har kunden en ordre på samme adresse fra de sidste 14 dage? Det kan være den samme sag, så et menneske afgør det. */
export async function findMuligDublet(klient: MinubaKlient, kundeId: string, adresse: Adresse, nu: Date = new Date()): Promise<MinubaOrdre | null> {
  const noegle = adresseNoegle(gadelinje(adresse), adresse.postnr);
  const fra = new Date(nu);
  fra.setUTCDate(fra.getUTCDate() - DAGE_UDEN_NUMMER);
  const updatedAfter = `${fra.toISOString().slice(0, 10)}T00:00:00.000+01:00`;
  const fundne: MinubaOrdre[] = [];
  for (const state of TILSTANDE) {
    const ordrer = await klient.hentAlle("Order", "orders", MinubaOrdre, { state, forAllUsers: true, updatedAfter, include: "addresses" });
    fundne.push(...ordrer.filter((o) => {
      const d = o.deliveryAddress;
      return taeller(o, state, klient) && sammeId(kundeId, o.clientId) && !!d && sammeSted(noegle, adresseNoegle([d.streetAddress, d.streetAddress2].filter(Boolean).join(" "), d.postCode ?? ""));
    }));
    if (fundne.length && klient.tilstand !== "test") break;
  }
  return vaelg(fundne);
}
