import type { Udtraek } from "../types.js";
import { grab, isoDato, parseAdresseEnLinje } from "../text.js";

/** Sydfyns Almene Boliger: ren mailtekst fra noreply@sab.dk, emne "Ordre R1xxxxxxxx" (porteret fra kode/mail-regler.py). */
export function laesSAB(t: string): Udtraek {
  const lejerBlok = (t.split(/\nLejer\n/)[1] ?? "").split(/\nAdresse\n/)[0] ?? "";
  const bem = (t.split("Bemærkninger")[1] ?? "").split("---")[0] ?? "";
  const tlf: string[] = [];
  for (const m of lejerBlok.matchAll(/(?:Mobil|Privat|Arbejde)\): (\d{8})/g)) tlf.push(m[1]!);
  for (const m of bem.matchAll(/(?<![\d%])(\d{8})(?!\d)/g)) tlf.push(m[1]!);
  const adresseRaa = grab(/\nAdresse\n(.+?)\n/, t);
  const leveringsdato = grab(/Leveringsdato: (.+?)\n/, t);
  const bemTekst = bem.replace(/\s+/g, " ").trim();
  return {
    format: "SAB",
    kundeNoegle: null,
    rekvNr: grab(/Ordrenr (R\d+)/, t),
    rekvDato: null,
    opgave: grab(/Ordrelinje 1 : (.+?)\n/, t),
    adresse: parseAdresseEnLinje(adresseRaa),
    adresseRaa,
    lejer: grab(/\nLejer\n(.+?)\n/, t),
    lejerTelefoner: tlf.filter((v, i, a) => a.indexOf(v) === i),
    lejerMail: grab(/Mail: (\S+@\S+)/, lejerBlok),
    lejemaal: grab(/Lejemål: (\S+)/, t),
    bestiltAf: grab(/Ansvarlig\nNavn: (.+?)\n/, t),
    bestillerMail: grab(/Ansvarlig\n[\s\S]*?Mail: (\S+@\S+)/, t),
    ean: grab(/EAN nr\.: (\d+)/, t),
    fakturaTil: null,
    noter: [
      ...(leveringsdato ? [`Ønsket leveringsdato: ${isoDato(leveringsdato) ?? leveringsdato}`] : []),
      ...(bemTekst ? [`Bemærkninger fra SAB: ${bemTekst}`] : []),
    ],
  };
}
