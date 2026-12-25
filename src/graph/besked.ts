import type { KontrolResultat } from "../mail/kontrol.js";
import type { Udtraek } from "../mail/types.js";
import { helAdresse } from "../minuba/adresse.js";
import { ordreLink } from "../minuba/sag.js";
import type { Fil } from "../fil.js";
import type { NyMail } from "./send.js";

export interface NySag {
  ordreId: string;
  ordrenr: number;
  kundenavn: string;
  udtraek: Udtraek;
  kontrol: KontrolResultat;
  filer: Fil[];
  /** Mailadresser. Er den ansvarlige også tildelt, sendes kun én mail. */
  tildelt: string[];
  ansvarlig: string;
  /** Andre, der skal have en kopi. */
  kopi?: string[];
}

/** Den første sætning i opgaven, højst 60 tegn. */
export function kortOpgave(opgave: string | null): string {
  const foerste = (opgave ?? "").replace(/\s+/g, " ").trim().split(/[.!?](?:\s|$)/)[0]!;
  return foerste.length <= 60 ? foerste : `${foerste.slice(0, 60).replace(/\s+\S*$/, "")} …`;
}

/** Beskeden til den tildelte, når kladden er oprettet og kontrolleret i Minuba. Skal sendes én gang pr. ordre. */
export function nySagMail(s: NySag): NyMail {
  const { udtraek: u, kontrol: k } = s;
  const adresse = u.adresse ? helAdresse(u.adresse) : (u.adresseRaa ?? "ukendt adresse");
  const linjer = [
    `Sag ${s.ordrenr} er oprettet som kladde i Minuba.`,
    ordreLink(s.ordreId),
    "",
    `Opgave: ${u.opgave ?? ""}`,
    `Adresse: ${adresse}`,
    `Lejer: ${u.lejer ?? "står ikke på rekvisitionen"}`,
    `Telefon: ${u.lejerTelefoner.join(", ") || "står ikke på rekvisitionen"}`,
    "",
    `Kunde: ${s.kundenavn}`,
    `Rekv.nr.: ${u.rekvNr ?? ""}`,
    ...(u.bestiltAf ? [`Bestilt af: ${u.bestiltAf}`] : []),
    `Foreslået ordretype: ${k.ordretype.navn}`,
    ...(k.opfoelgning ? ["", "Det ligner en opfølgning på en tidligere sag."] : []),
    ...(k.noter.length ? ["", "Bemærk:", ...k.noter.map((n) => `- ${n}`)] : []),
  ];
  const opgave = kortOpgave(u.opgave);
  return {
    til: s.tildelt,
    cc: [...new Set([s.ansvarlig, ...(s.kopi ?? [])])],
    emne: `${k.akut ? "AKUT: " : ""}Ny rensesag ${s.ordrenr}: ${adresse}${opgave ? ` – ${opgave}` : ""}`,
    tekst: linjer.join("\n"),
    filer: s.filer,
    ordrenr: s.ordrenr,
  };
}
