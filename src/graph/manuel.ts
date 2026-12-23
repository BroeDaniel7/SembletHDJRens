import type { Afgoerelse } from "../mail/afgoer.js";
import type { TenantConfig } from "../tenant.js";
import { oprindeligAfsender } from "../mail/kunde.js";
import { helAdresse } from "../minuba/adresse.js";
import type { HentetMail } from "./postkasse.js";
import type { NyMail } from "./send.js";

export interface ManuelSag {
  mail: Pick<HentetMail, "input" | "filer" | "udeladt" | "modtaget">;
  afgoerelse: Pick<Extract<Afgoerelse, { vej: "manuel" | "ikke_rens" }>, "vej" | "aarsager" | "udtraek">;
  /** Mailadressen på den, der tager tvivlssager (manuelBehandlingTil i kundeopsætningen). */
  til: string;
}

const dato = new Intl.DateTimeFormat("da-DK", { dateStyle: "short", timeStyle: "short", timeZone: "Europe/Copenhagen" });
const MAKS_TEKST = 5_000;

/** Mailteksten til en sag uden filer, hvor rekvisitionen er selve teksten. Linjer med kodeord gentages aldrig. */
function uddrag(body: string): string {
  const tekst = body
    .split("\n")
    .map((l) => (/kodeord|adgangskode|password|passwd/i.test(l) ? "[linje med kodeord er fjernet]" : l))
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return tekst.length > MAKS_TEKST ? `${tekst.slice(0, MAKS_TEKST)} …` : tekst;
}

/** Beskeden om en mail, appen ikke selv opretter. Skal sendes én gang pr. mail. */
export function manuelMail({ mail, afgoerelse: a, til }: ManuelSag, tenant: TenantConfig): NyMail {
  const u = a.udtraek;
  const ikkeRens = a.vej === "ikke_rens";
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
    ikkeRens ? "Mailen er ikke en rensesag, så der er ikke oprettet noget i Minuba." : "Appen er ikke sikker på denne mail, så der er ikke oprettet noget i Minuba.",
    `Mailen ligger stadig i indbakken i den fælles postkasse.`,
    "",
    "Årsag:",
    ...a.aarsager.map((x) => `- ${x}`),
    "",
    `Fra: ${oprindeligAfsender(mail.input, tenant)}`,
    `Emne: ${mail.input.subject}`,
    `Modtaget: ${dato.format(new Date(mail.modtaget))}`,
    ...(laest.length ? ["", "Det kunne læses (tjek det mod rekvisitionen):", ...laest] : []),
    ...(mail.udeladt.length ? ["", `Vedhæftninger, der ikke er med her: ${mail.udeladt.join(", ")}`] : []),
    ...(mail.filer.length ? [] : ["", "Mailens tekst:", uddrag(mail.input.body)]),
  ];
  return { til: [til], emne: `${ikkeRens ? "Ikke en rensesag" : "Manuel behandling"}: ${mail.input.subject || "(uden emne)"}`, tekst: linjer.join("\n"), filer: mail.filer };
}
