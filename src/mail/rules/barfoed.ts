import type { TenantConfig } from "../../tenant.js";
import { afsenderNavn, oprindeligAfsender } from "../kunde.js";
import { digits, parseAdresseEnLinje, phones } from "../text.js";
import { erBillede, type MailInput, type Udtraek } from "../types.js";

/** Skærmbilledet "Opgaveinfo" fra Barfoeds lejerapp. */
export const erBarfoed = (t: string): boolean => /^Kartotek:/m.test(t) && /^Lokation$/m.test(t) && /^Beskrivelse$/m.test(t);

/** Linjerne efter overskriften og frem til den næste, eller null, når en af dem mangler. */
function mellem(t: string, start: RegExp, slut: RegExp): string[] | null {
  const linjer = t.split("\n").map((l) => l.trim());
  const fra = linjer.findIndex((l) => start.test(l));
  const til = linjer.findIndex((l, i) => i > fra && slut.test(l));
  return fra < 0 || til < 0 ? null : linjer.slice(fra + 1, til).filter(Boolean);
}

function opgaveinfo(t: string) {
  const [lejer = "", ...bolig] = mellem(t, /^Kartotek:/, /^Emne$/) ?? [];
  // Overskriften "Beskrivelse" står to gange. Uden den næste overskrift kan teksten være skåret af.
  const beskrivelse = mellem(t, /^Beskrivelse$/, /^Tildeling af opgave/);
  return {
    lejemaal: /^Kartotek:\s*(\d+(?:-\d+)+)/m.exec(t)?.[1] ?? "",
    lejer,
    bolig: bolig.join(" "),
    emne: mellem(t, /^Emne$/, /^Notific/)?.join(" ") ?? "",
    lokation: mellem(t, /^Lokation$/, /^Beskrivelse$/)?.join(" ") ?? "",
    beskrivelse: beskrivelse?.filter((l) => l !== "Beskrivelse").join(" ") ?? null,
  };
}

const bogstaver = (s: string) => s.toLowerCase().replace(/[^a-zæøå0-9]/g, "");
/** Husnummer, etage og postnummer, som begge OCR-modeller skal være enige om. */
const stednoegle = (s: string) => {
  const a = parseAdresseEnLinje(s);
  return a && bogstaver(`${a.nr}|${a.etage ?? ""}|${a.postnr}`);
};

/**
 * Barfoed Group: en fritekstmail fra viceværten med rekvisitionsnummeret og skærmbilleder fra lejerappen.
 * Et forkert læst tal giver en forkert adresse, som ingen opdager. Derfor skal alle tal være ens i de to OCR-læsninger.
 * Returnerer årsagen, når reglen ikke er sikker.
 */
export function laesBarfoed(mail: MailInput, tenant: TenantConfig): Udtraek | string {
  const billeder = mail.attachments.filter(erBillede);
  const opgaver = billeder.filter((a) => erBarfoed(a.text ?? ""));
  const lejerkort = billeder.filter((a) => /^Lejerinfo:/m.test(a.text ?? ""));
  if (opgaver.length !== 1 || lejerkort.length > 1) return "Mailen har skærmbilleder af flere opgaver eller lejere";

  const o = opgaveinfo(opgaver[0]!.text!);
  const o2 = opgaveinfo(opgaver[0]!.kontrolTekst ?? "");
  if (o.beskrivelse === null) return "Hele opgavens beskrivelse kan ikke ses på billedet";
  const sted = stednoegle(o.lokation);
  if (!o.lejemaal || !sted) return "Adressen på billedet kan ikke læses";
  const uens =
    o.lejemaal !== o2.lejemaal ||
    sted !== stednoegle(o2.lokation) ||
    digits(o.emne) !== digits(o2.emne) ||
    digits(o.beskrivelse) !== digits(o2.beskrivelse);
  const usikker = "Tallene på billedet kan ikke læses sikkert";
  if (uens) return usikker;
  if (bogstaver(o.bolig) !== bogstaver(o.lokation)) return "Lejerens adresse og arbejdsstedet er ikke ens på billedet";

  const kort = lejerkort[0]?.text ?? "";
  const kort2 = lejerkort[0]?.kontrolTekst ?? "";
  const telefonlinjer = (t: string) => phones((t.match(/^.*telefon.*$/gim) ?? []).join("\n"));
  if (kort) {
    const felt = (navn: string) => new RegExp(`^${navn}\\s+(.+)$`, "m").exec(kort)?.[1] ?? "";
    if (/^Lejerinfo:\s*(\S+)/m.exec(kort)?.[1] !== o.lejemaal || bogstaver(felt("Navn")) !== bogstaver(o.lejer) || !bogstaver(o.lokation).startsWith(bogstaver(felt("Adresse")))) {
      return "Skærmbillederne er fra to forskellige lejere";
    }
    if (telefonlinjer(kort).join() !== telefonlinjer(kort2).join() || digits((kort.match(/^.*telefon.*$/gim) ?? []).join()) !== digits((kort2.match(/^.*telefon.*$/gim) ?? []).join())) return usikker;
  }

  const numre = new Set([...`${mail.subject}\n${mail.body}`.matchAll(/rekv(?:isitions?)?\.?[\s-]*(?:nr|nummer)?[.:\s]*(\d{5})(?!\d)/gi)].map((m) => m[1]!));
  if (numre.size > 1) return "Mailen har flere rekvisitionsnumre";
  const adresse = parseAdresseEnLinje(o.lokation)!;
  // Emner som "Korsgade 4 / Kongegade 7" er flere steder, men kun ét er på billedet.
  const emne = mail.subject.replace(/^(?:\s*(?:vs|sv|fw|fwd|re|videresendt)\s*:)+/i, "").trim();
  const andetSted = [...emne.matchAll(/([A-ZÆØÅ][a-zæøåéü]{3,})\s+(\d+)/g)].some(
    ([, vej, nr]) => !/^(?:rekv|lejl|lejem|ordre|opgave)/i.test(vej!) && !(adresse.gade.toLowerCase().endsWith(vej!.toLowerCase()) && digits(adresse.nr) === nr),
  );
  if (andetSted) return "Emnet nævner en anden adresse end billedet";

  const uaabnede = billeder.length - opgaver.length - lejerkort.length;
  return {
    format: "BARFOED",
    kundeNoegle: null,
    rekvNr: [...numre][0] ?? null,
    rekvDato: null,
    // Viceværtens emne er tit den egentlige bestilling, fx en stoppet faldstamme, hvor lejeren har meldt en stoppet vask.
    opgave: [/rekv/i.test(emne) ? "" : emne, o.emne, o.beskrivelse].map((s) => s.trim().replace(/\.$/, "")).filter(Boolean).join(". ") || null,
    adresse,
    adresseRaa: o.lokation,
    lejer: o.lejer || null,
    lejerTelefoner: telefonlinjer(kort),
    lejerMail: /^Email\s+(\S+@\S+\.\w+)$/m.exec(kort2)?.[1] ?? null,
    lejemaal: o.lejemaal,
    bestiltAf: afsenderNavn(mail, tenant),
    bestillerMail: oprindeligAfsender(mail, tenant),
    ean: null,
    fakturaTil: null,
    noter: ["Læst på skærmbilleder. Sammenlign med billederne", ...(uaabnede > 0 ? [`Mailen har ${uaabnede} billeder mere, som appen ikke har læst`] : [])],
  };
}
