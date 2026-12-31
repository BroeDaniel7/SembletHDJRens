import type { Kunde, TenantConfig } from "../tenant.js";
import { kanSoeges, type MailInput, type Udtraek } from "./types.js";
import { erAkut, erOpfoelgning, erRens, foreslaaOrdretype } from "./vurder.js";
import { kundeFraAfsender, oprindeligAfsender } from "./kunde.js";

export interface KontrolResultat {
  /** Alle krav er opfyldt, og sagen må oprettes. */
  sikker: boolean;
  /** Ikke en rensesag: opret intet, send mail om manuel behandling med "Ikke en rensesag". */
  ikkeRens: boolean;
  /** En rensesag, hvor alt andet end kunden er i orden. Et menneske skal godkende kunden, før sagen oprettes. */
  nyKunde: boolean;
  /** Årsager i klart sprog til mailen om manuel behandling. */
  fejl: string[];
  /** Noter, der kommer med på sagen (fx manglende lejertelefon). */
  noter: string[];
  ordretype: { navn: string; id: string };
  akut: boolean;
  opfoelgning: boolean;
}

const staarI = (tekst: string, rekv: string) => new RegExp(`(?<![\\dA-Za-z])${rekv.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?!\\d)`).test(tekst);

/** Er mailen sendt fra en adresse, kunden ikke plejer at bruge? Kunder med samme format, fx Hedelundparken og AB, deler afsendere. */
function ukendtAfsender(mail: MailInput, kunde: Kunde, tenant: TenantConfig): boolean {
  const afsender = oprindeligAfsender(mail, tenant);
  if (tenant.egneDomaener.some((d) => afsender.endsWith(`@${d}`)) || (!kunde.afsendere.length && !kunde.format)) return false;
  const fra = kundeFraAfsender(afsender, tenant);
  return !(fra && (fra.noegle === kunde.noegle || (fra.format !== null && fra.format === kunde.format)));
}

/**
 * Lag 2: kontrollerne. Bruges både på reglernes og Claudes svar.
 * Krav: kunden kendes ud fra rekvisitionen, rekv.nr. passer til kundens mønster og modsiges ikke af emnet,
 * adressen har gade, nummer og postnummer, der er en opgavetekst, og det er en rense- eller spulesag.
 * En ukendt afsender stopper aldrig en sag (Daniel, 23. december 2026). Den giver kun en note.
 * Er kunden ikke på listen, er der intet mønster at holde rekv.nr. op imod, og det må mangle.
 * `claudeRens` er Claudes svar på, om det er en rensesag. Det afgør sagen, når søgeordene ikke kan. Er de uenige, afgør et menneske den.
 * `fundet` er kunden, når den ikke kunne ses på kundelisten, men er fundet i Minuba på navnet.
 * Mangler kun lejertelefon eller lejernavn, oprettes sagen alligevel med en note.
 */
export function kontroller(u: Udtraek, mail: MailInput, tenant: TenantConfig, claudeRens: boolean | null = null, fundet: Kunde | null = null): KontrolResultat {
  const kundeFejl: string[] = [];
  const fejl: string[] = [];
  const noter = [...u.noter];

  const kunde = fundet ?? tenant.kunder.find((k) => k.noegle === u.kundeNoegle) ?? null;
  const paaListen = tenant.kunder.some((k) => k.noegle === kunde?.noegle);
  if (!kunde) kundeFejl.push(u.format === "AB" && u.fakturaTil ? "Fakturaen skal stiles til en kunde, der ikke er på kundelisten" : "Kan ikke se, hvem kunden er");
  else if (fundet) noter.push(`Kunden er ${paaListen ? "" : "ikke på appens kundeliste, men "}fundet i Minuba på navnet: ${fundet.navn}. Kontrollér, at det er den rigtige`);
  else if (ukendtAfsender(mail, kunde, tenant)) noter.push(`Mailen er sendt fra en anden adresse, end ${kunde.navn} plejer at bruge. Kunden er fundet ud fra rekvisitionen`);

  const rekv = u.rekvNr?.trim() ?? "";
  const tekst = `${mail.subject}\n${mail.body}\n${mail.attachments.map((a) => a.text ?? "").join("\n")}`;
  if (!rekv) {
    if (paaListen) fejl.push("Rekvisitionsnummeret mangler");
    else noter.push("Rekvisitionsnummeret mangler på rekvisitionen");
  } else if (paaListen && !new RegExp(kunde!.rekvMoenster).test(rekv)) fejl.push(`Rekvisitionsnummeret ${rekv} ligner ikke ${kunde!.navn}s numre`);
  else if (!staarI(tekst, rekv)) {
    // Et billede har ingen sikker tekst at søge i. Så er nummeret kun set af Claude.
    if (kanSoeges(mail) || paaListen) fejl.push(`Rekvisitionsnummeret ${rekv} kan ikke genfindes i mailen`);
    else noter.push(`Rekvisitionsnummeret ${rekv} er læst på et billede. Kontrollér det`);
  } else if (paaListen && !staarI(mail.subject, rekv)) {
    // Emnet må gerne mangle nummeret, men ikke have et andet.
    const andet = mail.subject.match(/R?\d+/g)?.find((n) => new RegExp(kunde!.rekvMoenster).test(n));
    if (andet) fejl.push(`Rekvisitionsnummeret er ${rekv} i rekvisitionen, men ${andet} i emnet`);
  }

  if (!u.adresse) fejl.push(`Arbejdsadressen mangler gade, nummer eller postnummer${u.adresseRaa ? ` (læst: "${u.adresseRaa}")` : ""}`);

  const opgave = u.opgave?.trim() ?? "";
  const helTekst = `${mail.subject}\n${opgave}`;
  const ord = opgave ? erRens(helTekst, tenant) : null;
  const uenige = ord !== null && claudeRens !== null && ord !== claudeRens;
  const rens = uenige ? null : (ord ?? claudeRens);
  if (uenige) fejl.push(`Søgeordene og Claude er uenige om, hvorvidt det er en rensesag: "${opgave}"`);
  else if (rens !== false && !opgave) fejl.push("Der står ikke, hvad der skal laves");
  else if (rens === null) fejl.push(`Kan ikke afgøre, om det er en rense- eller spulesag: "${opgave}"`);

  if (u.lejerTelefoner.length === 0) noter.push("Lejerens telefonnummer mangler på rekvisitionen");
  if (!u.lejer) noter.push("Lejerens navn mangler på rekvisitionen");

  const ikkeRens = rens === false;
  return {
    sikker: kundeFejl.length === 0 && fejl.length === 0 && !ikkeRens,
    ikkeRens,
    nyKunde: !kunde && fejl.length === 0 && !ikkeRens,
    fejl: [...(ikkeRens ? ["Ikke en rensesag"] : []), ...kundeFejl, ...fejl],
    noter,
    ordretype: foreslaaOrdretype(helTekst, tenant),
    akut: erAkut(helTekst),
    opfoelgning: erOpfoelgning(helTekst),
  };
}
