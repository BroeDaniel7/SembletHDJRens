import type { TilMenneske } from "../mail/afgoer.js";
import type { TenantConfig } from "../tenant.js";
import { oprindeligAfsender } from "../mail/kunde.js";
import { udenKodeord } from "../mail/text.js";
import { helAdresse } from "../minuba/adresse.js";
import type { HentetMail } from "./postkasse.js";
import type { NyMail } from "./send.js";

export interface ManuelSag {
  mail: Pick<HentetMail, "input" | "filer" | "udeladt" | "modtaget">;
  afgoerelse: TilMenneske;
  /** Mailadresserne på dem, der tager sagen (manuelBehandlingTil eller nyKundeTil i kundeopsætningen). */
  til: string[];
}

const dato = new Intl.DateTimeFormat("da-DK", { dateStyle: "short", timeStyle: "short", timeZone: "Europe/Copenhagen" });
const MAKS_TEKST = 5_000;

/** Mailteksten til en sag uden filer, hvor rekvisitionen er selve teksten. Linjer med kodeord gentages aldrig. */
function uddrag(body: string): string {
  const tekst = udenKodeord(body)
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return tekst.length > MAKS_TEKST ? `${tekst.slice(0, MAKS_TEKST)} …` : tekst;
}

const TEKSTER: Record<TilMenneske["vej"], { emne: string; start: string }> = {
  manuel: { emne: "Manuel behandling", start: "Appen er ikke sikker på denne mail, så der er ikke oprettet noget i Minuba." },
  ikke_rens: { emne: "Ikke en rensesag", start: "Mailen er ikke en rensesag, så der er ikke oprettet noget i Minuba." },
  ny_kunde: { emne: "Ny kunde skal godkendes", start: "Det ligner en rensesag fra en kunde, appen ikke kender. Der er ikke oprettet noget i Minuba endnu." },
  fejl: { emne: "Fejl", start: "Appen kunne ikke gøre denne mail færdig. Kontrollér i Minuba, om sagen er oprettet, før du opretter den selv." },
};

/** En kunde på listen, som navnet kan være. Kun et forslag til den, der godkender. */
function ligner(navn: string, tenant: TenantConfig): string | null {
  const norm = (s: string) => s.toLowerCase().replace(/[^a-zæøå0-9]/g, "");
  const n = norm(navn);
  return n.length < 4 ? null : (tenant.kunder.find((k) => norm(k.navn).includes(n) || n.includes(norm(k.navn)))?.navn ?? null);
}

/** Beskeden om en mail, appen ikke selv opretter. Skal sendes én gang pr. mail. */
export function manuelMail({ mail, afgoerelse: a, til }: ManuelSag, tenant: TenantConfig): NyMail {
  const u = a.udtraek;
  const { emne, start } = TEKSTER[a.vej];
  const forslag = a.kundeNavn ? ligner(a.kundeNavn, tenant) : null;
  const nyKunde = [
    "",
    ...(a.kundeNavn || !a.kandidater ? [`Kunde ifølge rekvisitionen: ${a.kundeNavn ?? "står der ikke"}`] : ["Appen har ikke læst kundens navn. Se mailen nedenfor."]),
    ...(a.kundeNavn && a.kandidater
      ? a.kandidater.length
        ? ["Kunder i Minuba, det kan være:", ...a.kandidater.map((k) => `- ${k}`)]
        : ["Der er ingen kunde med det navn i Minuba."]
      : []),
    ...(forslag ? [`Det kan være ${forslag}, som er på kundelisten i forvejen.`] : []),
    "",
    "Det skal du gøre:",
    "- Er kunden ny, så opret den i Minuba med samme navn som på rekvisitionen. Appen finder den selv.",
    "- Er det en af kunderne ovenfor, så få den tilføjet på appens kundeliste.",
    "Derefter opretter appen selv sagen, hvis mailen stadig ligger i indbakken og er under 30 dage gammel.",
  ];
  const laest = u
    ? [
        ["Rekv.nr.", u.rekvNr],
        ["Opgave", u.opgave],
        ["Adresse", u.adresse ? helAdresse(u.adresse) : u.adresseRaa],
        ["Lejer", u.lejer],
        ["Telefon", u.lejerTelefoner.join(", ")],
      ].flatMap(([navn, v]) => (v ? [`${navn}: ${v}`] : []))
    : [];
  const linjer = [
    start,
    ...(a.vej === "fejl" ? [] : ["Mailen ligger stadig i indbakken i den fælles postkasse."]),
    ...(a.vej === "ny_kunde" ? nyKunde : []),
    "",
    "Årsag:",
    ...a.aarsager.map((x) => `- ${x}`),
    "",
    `Fra: ${oprindeligAfsender(mail.input, tenant)}`,
    `Emne: ${mail.input.subject}`,
    `Modtaget: ${dato.format(new Date(mail.modtaget))}`,
    ...(laest.length ? ["", "Det kunne læses (tjek det mod rekvisitionen):", ...laest] : []),
    ...(mail.udeladt.length ? ["", `Vedhæftninger, der ikke er med her: ${mail.udeladt.join(", ")}`] : []),
    ...(mail.filer.length && (a.kundeNavn || a.vej !== "ny_kunde") ? [] : ["", "Mailens tekst:", uddrag(mail.input.body)]),
  ];
  return { til, emne: `${emne}: ${mail.input.subject || "(uden emne)"}`, tekst: linjer.join("\n"), filer: mail.filer };
}
