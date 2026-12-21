import type { Udtraek } from "../types.js";
import { digits, grab, isoDato, leftColumn, parseAdresse, phones } from "../text.js";

/** Arbejdernes Boligforening Odense: PDF "REKVISITION" (porteret fra kode/mail-regler.py). */
export function laesAB(t: string): Udtraek {
  const noter: string[] = [];
  const efterAdresse = t.split("Adresse for arbejdets")[1] ?? "";
  const adresseBlok = (efterAdresse.split("Arbejde der ønskes")[0] ?? "").split("\n").slice(1).join("\n");
  const a = leftColumn(adresseBlok, 60);

  const jobBlok = (t.split("Arbejde der ønskes udført")[1] ?? "").split("Rekvisitionen må kun")[0] ?? "";
  const job = jobBlok.split("\n").slice(1).map((l) => l.trim()).filter(Boolean);

  const fakturaBlok = (t.split("Faktura skal stiles:")[1] ?? "").split(/Rekvisi?t?i?onsnr/)[0] ?? "";
  const faktura = leftColumn(fakturaBlok, 80);

  // Linjerne i adresseblokken: [lejer, gade, postnr og by]. Mangler lejeren, er der kun to.
  const postIdx = a.findIndex((l) => /^\d{4}\s+\S/.test(l));
  const gadeLinje = postIdx >= 1 ? a[postIdx - 1] : undefined;
  const lejer = postIdx === 2 ? a[0]! : null;

  const beboerTlf = digits(grab(/Beboers tlfnr\.\s*([\d\- ]+)/, t));
  const tlf = [...(beboerTlf.length === 8 ? [beboerTlf] : []), ...phones(job.join("\n"))].filter((v, i, arr) => arr.indexOf(v) === i);

  return {
    format: "AB",
    kundeNoegle: null,
    rekvNr: grab(/Rekvisi?t?i?onsnr\.\s+(\d+)/, t),
    rekvDato: isoDato(grab(/Odense, den\s+([\d.]+)/, t)),
    opgave: job[0] ?? null,
    adresse: parseAdresse(gadeLinje, postIdx >= 0 ? a[postIdx] : undefined),
    adresseRaa: postIdx >= 1 ? `${gadeLinje}, ${a[postIdx]}` : null,
    lejer,
    lejerTelefoner: tlf,
    lejerMail: null,
    lejemaal: null,
    bestiltAf: grab(/bestilt af :\s+(.+?)\n/, t),
    bestillerMail: grab(/Færdigmeld venligst til:\s+(\S+)/, t),
    ean: null,
    fakturaTil: faktura[0] ?? null,
    noter,
  };
}
