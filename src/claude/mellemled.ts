import type { NyMail } from "../graph/send.js";
import { ClaudeSvar, INSTRUKS, mailTekst } from "./svar.js";
import type { ReserveMail } from "./reserve.js";

/**
 * Claude uden API-nøgle, kun til test: et menneske får spørgsmålet på mail, sætter det ind i Claude og svarer med Claudes svar.
 * Svaret går til den fælles postkasse, så appen ikke skal læse nogens egen indbakke.
 */
const EMNE = "Indsæt i Claude";

const SKEMA = `Svar kun med ét JSON-objekt i en kodeblok og ingen anden tekst. Alle felter skal med. Brug null, når noget mangler.
{
  "rekvNr": tekst eller null,
  "rekvDato": "ÅÅÅÅ-MM-DD" eller null,
  "opgave": tekst eller null,
  "adresse": {"gade": tekst, "nr": tekst, "etage": tekst eller null, "postnr": tekst, "by": tekst} eller null,
  "adresseRaa": tekst eller null,
  "lejer": tekst eller null,
  "lejerTelefoner": [tekst],
  "lejerMail": tekst eller null,
  "lejemaal": tekst eller null,
  "bestiltAf": tekst eller null,
  "bestillerMail": tekst eller null,
  "ean": tekst eller null,
  "fakturaTil": tekst eller null,
  "kundeNavn": tekst eller null,
  "erRensesag": true, false eller null,
  "antalSager": helt tal,
  "tvivl": [tekst]
}`;

export function indsaetMail(mail: ReserveMail, ref: string, til: string, svarTil: string): NyMail {
  const tekst = [
    "Reglerne kunne ikke læse denne mail alene.",
    "",
    `1. Kopiér alt under stregen ind i en ny chat i Claude${mail.filer.length ? `, og vedhæft ${mail.filer.length === 1 ? "filen" : `de ${mail.filer.length} filer`} fra denne mail` : ""}.`,
    "2. Svar på denne mail med Claudes svar øverst. Lad emnet stå, for nummeret i emnet kobler svaret til sagen.",
    "",
    "----------------------------------------",
    INSTRUKS,
    "",
    SKEMA,
    "",
    mailTekst(mail.input),
  ].join("\n");
  return { til: [til], svarTil, emne: `${EMNE} [${ref}]: ${mail.input.subject}`, tekst, filer: mail.filer };
}

/** Nummeret i emnet på et svar, eller null, når mailen ikke er et svar på "Indsæt i Claude". */
export const svarRef = (emne: string): string | null => new RegExp(`${EMNE} \\[([0-9a-f]{8})\\]`, "i").exec(emne)?.[1]?.toLowerCase() ?? null;

/** Det første hele {...} fra hver startparentes i teksten. */
function* objekter(t: string): Generator<string> {
  for (let start = t.indexOf("{"); start >= 0; start = t.indexOf("{", start + 1)) {
    let dybde = 0;
    let iTekst = false;
    for (let i = start; i < t.length; i++) {
      const c = t[i];
      if (iTekst) {
        if (c === "\\") i++;
        else if (c === '"') iTekst = false;
      } else if (c === '"') iTekst = true;
      else if (c === "{") dybde++;
      else if (c === "}" && --dybde === 0) {
        yield t.slice(start, i + 1);
        break;
      }
    }
  }
}

/** Claudes svar ud af en mail. Mailprogrammer kan have delt lange linjer og ændret anførselstegn. */
export function laesIndsatSvar(body: string): ClaudeSvar | null {
  const enLinje = body.replace(/\s+/g, " ");
  for (const tekst of [enLinje, enLinje.replace(/[“”„]/g, '"')]) {
    for (const kandidat of objekter(tekst)) {
      try {
        const svar = ClaudeSvar.safeParse(JSON.parse(kandidat));
        if (svar.success) return svar.data;
      } catch {
        /* ikke JSON */
      }
    }
  }
  return null;
}
