import type { Adresse, Udtraek } from "../mail/types.js";
import { digits } from "../mail/text.js";
import type { MinubaKlient } from "./klient.js";
import { MinubaAdresse } from "./typer.js";

/** "Testvej 10, 1.th" */
export const gadelinje = (a: Adresse): string => `${a.gade} ${a.nr}${a.etage ? `, ${a.etage}` : ""}`;
export const helAdresse = (a: Adresse): string => `${gadelinje(a)}, ${a.postnr} ${a.by}`;

function normGade(gade: string): string {
  return gade
    .toLowerCase()
    .replace(/\bvester\b/g, "vestre")
    .replace(/\b(sdr|søndre)\b\.?/g, "sønder")
    .replace(/\bgl\b\.?/g, "gammel")
    .replace(/\b(st|store)\b\.?/g, "store")
    .replace(/[^a-zæøåüéö0-9]/g, "");
}

/** "1. sal, dør 1", "1. 1." og "1.1" bliver ens. */
function normEtage(etage: string): string {
  const t = etage
    .toLowerCase()
    .replace(/stuen|stue/g, "st")
    .replace(/til højre/g, "th")
    .replace(/til venstre/g, "tv")
    .replace(/\b(sal|dør)(?![a-zæøå])/g, " ");
  return (t.match(/\d+|[a-zæøå]+/g) ?? []).join(".");
}

/**
 * En nøgle, der er ens for to skrivemåder af samme adresse. null, når adressen ikke kan læses entydigt,
 * fx "Testvej 12-14" eller "Testvej 1 + 3". Så regnes den ikke for et match.
 */
export function adresseNoegle(linje: string, postnr: string): string | null {
  const m = /^\s*(.*?[a-zæøåüéö.])\s*(\d+)\s*([a-zæøå](?![a-zæøå]))?\s*(.*)$/i.exec(linje);
  if (!m || !/^\d{4}$/.test(postnr.trim())) return null;
  const rest = m[4]!;
  if (/^[-–+/&]|\bog\b|\+/i.test(rest)) return null;
  return [postnr.trim(), normGade(m[1]!), `${Number(m[2])}${(m[3] ?? "").toLowerCase()}`, normEtage(rest)].join("|");
}

/**
 * En af kundens adresser kan kun genbruges, hvis den ikke er knyttet til en anden lejer.
 * Ellers ville den nye sag vise den forrige lejers navn eller telefonnummer.
 */
function kanGenbruges(a: MinubaAdresse, att: string | null, telefon: string | null): boolean {
  const samme = (iMinuba: string | null | undefined, ny: string | null) => !iMinuba?.trim() || iMinuba.trim().toLowerCase() === ny?.toLowerCase();
  const tlf = digits(a.cellPhone).replace(/^45(?=\d{8}$)/, "");
  return a.addressType === "DELIVERY" && !a.deleted && samme(a.att, att) && (!tlf || tlf === telefon);
}

export interface Arbejdsadresse {
  id: string;
  ny: boolean;
}

/** Finder arbejdsadressen blandt kundens adresser eller opretter den. */
export async function findEllerOpretAdresse(
  klient: MinubaKlient,
  kunde: { minubaId: string; navn: string },
  u: Pick<Udtraek, "adresse" | "lejer" | "lejerTelefoner">,
): Promise<Arbejdsadresse> {
  if (!u.adresse) throw new Error("Arbejdsadressen mangler");
  const att = u.lejer ? `Lejer: ${u.lejer}` : null;
  const telefon = u.lejerTelefoner[0] ?? null;
  const noegle = adresseNoegle(gadelinje(u.adresse), u.adresse.postnr);
  if (noegle) {
    const alle = await klient.hentAlle("Address", "addresses", MinubaAdresse, { clientId: kunde.minubaId });
    const fundet = alle.find(
      (a) => kanGenbruges(a, att, telefon) && adresseNoegle([a.streetAddress, a.streetAddress2].filter(Boolean).join(" "), a.postCode ?? "") === noegle,
    );
    if (fundet) return { id: fundet.id, ny: false };
  }
  // Uden clientId hører adressen kun til ordren, så lejerens navn og nummer ikke lægges i kundens adresseliste.
  const id = await klient.opret("Address", {
    addressType: "DELIVERY",
    name: kunde.navn,
    streetAddress: gadelinje(u.adresse),
    postCode: u.adresse.postnr,
    city: u.adresse.by,
    country: "Danmark",
    att,
    cellPhone: telefon,
  });
  return { id, ny: true };
}
