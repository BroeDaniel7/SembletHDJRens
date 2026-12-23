import type { Kunde, TenantConfig } from "../tenant.js";
import type { MailInput, Udtraek } from "./types.js";
import { digits } from "./text.js";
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

/**
 * Lag 2: kontrollerne. Bruges både på reglernes og Claudes svar.
 * Krav (brief 18. december 2026): kunden kendes på afsenderen, rekv.nr. passer til kundens mønster og står ens i emne og rekvisition,
 * adressen har gade, nummer og postnummer, der er en opgavetekst, og det er en rense- eller spulesag.
 * Er afsenderen ukendt, er der intet mønster at holde rekv.nr. op imod. Det må mangle, men skal kunne genfindes i mailen.
 * `claudeRens` er Claudes svar på, om det er en rensesag. Det afgør sagen, når søgeordene ikke kan. Er de uenige, afgør et menneske den.
 * `fundet` er kunden, når afsenderen ikke er på kundelisten, men kunden er fundet i Minuba.
 * Mangler kun lejertelefon eller lejernavn, oprettes sagen alligevel med en note.
 */
export function kontroller(u: Udtraek, mail: MailInput, tenant: TenantConfig, claudeRens: boolean | null = null, fundet: Kunde | null = null): KontrolResultat {
  const kundeFejl: string[] = [];
  const fejl: string[] = [];
  const noter = [...u.noter];

  const afsender = oprindeligAfsender(mail, tenant);
  const kundeAfsender = kundeFraAfsender(afsender, tenant);
  const kunde = fundet ?? tenant.kunder.find((k) => k.noegle === u.kundeNoegle) ?? null;
  const paaListen = !fundet || tenant.kunder.some((k) => k.noegle === fundet.noegle);
  if (fundet) noter.push(`Afsenderen er ikke på appens kundeliste. Kunden er fundet i Minuba på navnet: ${fundet.navn}. Kontrollér, at det er den rigtige`);
  else if (!kundeAfsender) kundeFejl.push(`Kan ikke se, hvem kunden er: afsenderen (${afsender}) er ikke på kundelisten`);
  else if (!kunde) kundeFejl.push("Kan ikke se, hvem kunden er");
  else if (kunde.noegle !== kundeAfsender.noegle && !(kundeAfsender.format === "AB" && kunde.fakturaTilIndeholder)) {
    kundeFejl.push(`Kunden passer ikke til afsenderen: rekvisitionen peger på ${kunde.navn}, men mailen er fra ${kundeAfsender.navn}`);
  }

  const rekv = u.rekvNr?.trim() ?? "";
  if (!kundeAfsender) {
    const kanSoeges = mail.attachments.every((a) => a.text);
    const kilde = [mail.subject, mail.body, ...mail.attachments.map((a) => a.text ?? "")].join("\n");
    if (!rekv && !(fundet && paaListen)) noter.push("Rekvisitionsnummeret mangler på rekvisitionen");
    else if (!rekv) fejl.push("Rekvisitionsnummeret mangler");
    else if (fundet && !new RegExp(fundet.rekvMoenster).test(rekv)) fejl.push(`Rekvisitionsnummeret ${rekv} ligner ikke ${fundet.navn}s numre`);
    else if (kanSoeges && !kilde.includes(rekv)) fejl.push(`Rekvisitionsnummeret ${rekv} kan ikke genfindes i mailen`);
  } else if (!rekv) fejl.push("Rekvisitionsnummeret mangler");
  else if (kunde && !new RegExp(kunde.rekvMoenster).test(rekv)) fejl.push(`Rekvisitionsnummeret ${rekv} ligner ikke ${kunde.navn}s numre`);
  else {
    const iEmne = rekv.startsWith("R") ? mail.subject.includes(rekv) : digits(mail.subject).includes(digits(rekv));
    // Kunder uden fast format (fx Barfoed) skriver nummeret i mailteksten og ikke altid i emnet.
    const iTeksten = kunde?.format === null && new RegExp(`(?<![\\dA-Za-z])${rekv}(?!\\d)`).test(mail.body);
    if (!iEmne && !iTeksten) fejl.push(`Rekvisitionsnummeret ${rekv} står ikke i emnet "${mail.subject}"${kunde?.format === null ? " eller i mailteksten" : ""}`);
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
    nyKunde: !kundeAfsender && !fundet && fejl.length === 0 && !ikkeRens,
    fejl: [...(ikkeRens ? ["Ikke en rensesag"] : []), ...kundeFejl, ...fejl],
    noter,
    ordretype: foreslaaOrdretype(helTekst, tenant),
    akut: erAkut(helTekst),
    opfoelgning: erOpfoelgning(helTekst),
  };
}
