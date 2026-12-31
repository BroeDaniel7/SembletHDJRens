import type { Udtraek } from "../types.js";
import { digits, grab, isoDato, leftColumn, parseAdresse, phones } from "../text.js";

/** FAB: PDF "Rekvisition – Drift – Nr. 8xxxxx". Side 2 er standardvilkår og læses ikke (porteret fra kode/mail-regler.py). */
export function laesFAB(t: string): Udtraek {
  const job = ((t.split("Til udførelse/levering:")[1] ?? "").split("Leveringsadresse")[0] ?? "").split(/\s+/).filter(Boolean).join(" ");

  const blok = ((t.split("Leveringsadresse:")[1] ?? "").split("Betalingsbetingelser")[0] ?? "").split("\n").slice(1).join("\n");
  const L = leftColumn(blok, 66);
  const i = L.findIndex((l) => /^\d{4}\s+\S/.test(l));
  const gadeLinje = i >= 1 ? L[i - 1] : undefined;
  const lejer = i === 2 ? L[0]! : null;
  const efter = i >= 0 ? L.slice(i + 1).join("\n") : "";

  // Nummeret under HDJ's adresse, fx 1-108-32, har ingen overskrift på rekvisitionen. Det må ikke kaldes lejemål på sagen (Daniel, 31. december 2026).
  const nummer = grab(/\n\s+(\d+-\d+-[\d-]+)\s*\n/, t);
  const vedr = grab(/\s{2,}Vedr\. (\S.*?)[ \t]*\n/, t);

  return {
    format: "FAB",
    kundeNoegle: null,
    rekvNr: grab(/Nr\. (\d{6})/, t),
    rekvDato: isoDato(grab(/(\d\d-\d\d-\d{4})/, t)),
    opgave: job || null,
    adresse: parseAdresse(gadeLinje, i >= 0 ? L[i] : undefined),
    adresseRaa: i >= 1 ? `${gadeLinje}, ${L[i]}` : null,
    lejer,
    lejerTelefoner: phones(`${job}\n${efter}`),
    lejerMail: null,
    lejemaal: null,
    bestiltAf: grab(/Bestilt af:\s*\n.{60,}?\s{2,}(\S.*?)\n/s, t),
    bestillerMail: grab(/(\S+@fabbo\.dk)/, t),
    ean: digits(grab(/EAN-nr\. ([\d ]+)/, t)) || null,
    fakturaTil: null,
    noter: [...(vedr ? [`Vedrører FAB's afdeling ${vedr}`] : []), ...(nummer ? [`FAB's nummer på rekvisitionen: ${nummer}`] : [])],
  };
}
