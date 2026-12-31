import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { loadTenant } from "../src/tenant.js";
import { laesMedRegler } from "../src/mail/laes.js";
import { kontroller } from "../src/mail/kontrol.js";
import type { MailInput } from "../src/mail/types.js";

const tenant = loadTenant("config/tenants/hdj.json");
const fixture = (navn: string): MailInput => JSON.parse(readFileSync(`fixtures/mail/${navn}.json`, "utf8"));

function laes(navn: string) {
  const mail = fixture(navn);
  const r = laesMedRegler(mail, tenant);
  if (r.status !== "laest") throw new Error(r.aarsag);
  return { u: r.udtraek, k: kontroller(r.udtraek, mail, tenant) };
}

// Facit: de ordrer, HDJ selv har oprettet i Minuba (AB 140095 -> 25480, FAB 879700 -> 25420, FAB 883223 -> 25466, SAB R115260066 -> 25318).
// Lejeroplysningerne i fixtures er anonymiserede.
describe("rigtige rekvisitioner (anonymiserede)", () => {
  it("AB 140095", () => {
    const { u, k } = laes("ab-140095");
    expect(u).toMatchObject({
      kundeNoegle: "ab",
      rekvNr: "140095",
      rekvDato: "2026-11-26",
      opgave: "Stoppet Kv",
      adresse: { gade: "Testvej", nr: "10", etage: "1.th", postnr: "5000", by: "Odense C" },
      lejer: "Anna Hansen",
      lejerTelefoner: ["20000001"],
      bestiltAf: "Jan Høj",
      bestillerMail: "jh@abodense.dk",
      fakturaTil: "ARBEJDERNES BOLIGFORENING",
    });
    expect(k.fejl).toEqual([]);
    expect(k.sikker).toBe(true);
    expect(k.ordretype.navn).toBe("Rensning af afløb");
  });

  it("FAB 879700 (uden lejernavn)", () => {
    const { u, k } = laes("fab-879700");
    expect(u).toMatchObject({
      kundeNoegle: "fab",
      rekvNr: "879700",
      rekvDato: "2026-11-17",
      lejemaal: null,
      noter: ["Vedrører FAB's afdeling 108 - Spurvevænget - St. Testestræde", "FAB's nummer på rekvisitionen: 1-108-32"],
      adresse: { gade: "Store Testestræde", nr: "5", etage: "1. 1.", postnr: "5610", by: "Assens" },
      lejer: null,
      lejerTelefoner: ["50000002"],
      bestiltAf: "Jens G",
      ean: "5790000394524",
    });
    expect(u.opgave).toMatch(/^køkkenvask stoppet\. .* kontakt beboer på nr 5000-0002$/);
    expect(k.sikker).toBe(true);
    expect(k.noter).toContain("Lejerens navn mangler på rekvisitionen");
    expect(k.ordretype.navn).toBe("Rensning af afløb");
  });

  // Facit: ordre 25106.
  it("Barfoed 51839 (skærmbilleder)", () => {
    const { u, k } = laes("barfoed-51839");
    expect(u).toMatchObject({
      format: "BARFOED",
      kundeNoegle: "barfoed",
      rekvNr: "51839",
      opgave: "Delvis stoppet faldstamme. stoppet vask. vasken i køkkenet er stoppet lejer har renset hvad de kan det er længere ned",
      adresse: { gade: "Testergade", nr: "51", etage: "lejl. 4", postnr: "5000", by: "Odense C" },
      lejemaal: "99-000-0001-01",
      lejer: "Åse Prøve",
      lejerTelefoner: ["20000004"],
      lejerMail: "aseprove1@example.com",
      bestiltAf: "Jim Test",
      bestillerMail: "jt@barfoedgroup.dk",
    });
    expect(k.fejl).toEqual([]);
    expect(k.ordretype.navn).toBe("Rensning af faldstamme");
  });

  it("FAB 883223 (opfølgning)", () => {
    const { u, k } = laes("fab-883223");
    expect(u).toMatchObject({
      kundeNoegle: "fab",
      rekvNr: "883223",
      rekvDato: "2026-11-23",
      lejemaal: null,
      noter: ["Vedrører FAB's afdeling 64 - Længehusene", "FAB's nummer på rekvisitionen: 1-64-15-18"],
      adresse: { gade: "Prøvevænget", nr: "17", etage: null, postnr: "5400", by: "Bogense" },
      lejer: "Berit Testine Jensens",
      lejerTelefoner: ["50000003"],
      opgave: "Toilet trækker stadig ikke godt nok. der skal en spulning til igen. Evt. kloak tv.",
    });
    expect(k.sikker).toBe(true);
    expect(k.opfoelgning).toBe(true);
    expect(k.ordretype.navn).toBe("Spuling af afløb");
  });

  it("SAB R115260066 (tre telefonnumre)", () => {
    const { u, k } = laes("sab-R115260066");
    expect(u).toMatchObject({
      kundeNoegle: "sab",
      rekvNr: "R115260066",
      opgave: "Stoppet toilet",
      lejemaal: "1-15-14",
      lejer: "Carl Testen Pedersen",
      lejerMail: "lejer@example.com",
      lejerTelefoner: ["30000004", "30000005", "30000006"],
      adresse: { gade: "Hjortøvænge", nr: "98", etage: null, postnr: "5700", by: "Svendborg" },
      bestiltAf: "Ulrik Siehr",
      ean: "5790001866440",
    });
    expect(k.sikker).toBe(true);
    expect(u.noter).toContain("Ønsket leveringsdato: 2026-11-25");
  });
});

describe("kontroller", () => {
  it.each(["ab-140095", "fab-879700", "sab-R115260066"])("%s fra en fremmed adresse og med et andet emne læses alligevel", (navn) => {
    const mail = { ...fixture(navn), from: "Per <per.privat@gmail.com>", subject: "Vil I kigge på den her?" };
    const r = laesMedRegler(mail, tenant);
    if (r.status !== "laest") throw new Error(r.aarsag);
    const k = kontroller(r.udtraek, mail, tenant);
    expect(r.udtraek.kundeNoegle).toBe(navn.split("-")[0]);
    expect(k.fejl).toEqual([]);
    expect(k.noter.join()).toMatch(/sendt fra en anden adresse/);
  });

  it("rekvisitionen vinder over en kendt afsender", () => {
    const r = laesMedRegler({ ...fixture("fab-879700"), from: "jh@abodense.dk" }, tenant);
    expect(r).toMatchObject({ status: "laest", udtraek: { kundeNoegle: "fab" } });
  });

  it.each([
    ["Andelsboligf. Hedelundparken", "hedelund"],
    ["Boligforeningen Ukendt", null],
  ])("AB-rekvisition, hvor fakturaen skal til %s", (navn, noegle) => {
    const mail = fixture("ab-140095");
    mail.attachments[0]!.text = mail.attachments[0]!.text!.replace(" ARBEJDERNES BOLIGFORENING", ` ${navn}`);
    const r = laesMedRegler(mail, tenant);
    if (r.status !== "laest") throw new Error(r.aarsag);
    expect(r.udtraek.kundeNoegle).toBe(noegle);
    expect(kontroller(r.udtraek, mail, tenant).sikker).toBe(noegle !== null);
  });

  it("en anden kunde med SAB's format bliver ikke til SAB", () => {
    const mail = fixture("sab-R115260066");
    mail.body = mail.body.replaceAll("Sydfyns Almene Boliger", "Odense Boligselskab").replaceAll("sab.dk", "eksempel.dk");
    expect(laesMedRegler({ ...mail, from: "noreply@sab.dk" }, tenant)).toMatchObject({ status: "ingen_regel", aarsag: "Der er endnu ingen faste regler for ODENSE BOLIGSELSKAB" });
  });

  it("videresendt af HDJ: den oprindelige afsender gælder", () => {
    const mail = { ...fixture("sab-R115260066"), from: "Jesper Nielsen <jesper@hdjke.dk>" };
    mail.body = `Fra: noreply@sab.dk <noreply@sab.dk>\nSendt: 25. november 2026 09:42\n\n${mail.body}`;
    const r = laesMedRegler(mail, tenant);
    expect(r.status).toBe("laest");
  });

  it("et andet rekv.nr. i emnet er en fejl", () => {
    const mail = { ...fixture("fab-883223"), subject: "RekvNr. 883224, toilet" };
    const r = laesMedRegler(mail, tenant);
    if (r.status !== "laest") throw new Error();
    const k = kontroller(r.udtraek, mail, tenant);
    expect(k.sikker).toBe(false);
    expect(k.fejl[0]).toMatch(/men 883224 i emnet/);
  });

  it("rekv.nr. skal passe til kundens mønster", () => {
    const mail = fixture("fab-883223");
    const r = laesMedRegler(mail, tenant);
    if (r.status !== "laest") throw new Error();
    const k = kontroller({ ...r.udtraek, rekvNr: "123" }, mail, tenant);
    expect(k.fejl).toContain("Rekvisitionsnummeret 123 ligner ikke Fyns almennyttig boligselskabs numre");
  });

  it("manglende adresse giver fejl", () => {
    const mail = fixture("ab-140095");
    const r = laesMedRegler(mail, tenant);
    if (r.status !== "laest") throw new Error();
    const k = kontroller({ ...r.udtraek, adresse: null }, mail, tenant);
    expect(k.sikker).toBe(false);
    expect(k.fejl.join()).toMatch(/Arbejdsadressen mangler/);
  });

  it("vandrør er ikke en rensesag", () => {
    const mail = fixture("ab-140095");
    const r = laesMedRegler(mail, tenant);
    if (r.status !== "laest") throw new Error();
    const k = kontroller({ ...r.udtraek, opgave: "Sprunget vandrør i kælder" }, { ...mail, subject: "Rek. 140095" }, tenant);
    expect(k.ikkeRens).toBe(true);
    expect(k.sikker).toBe(false);
    expect(k.fejl[0]).toBe("Ikke en rensesag");
  });

  it("uklar opgave er ikke sikker", () => {
    const mail = fixture("ab-140095");
    const r = laesMedRegler(mail, tenant);
    if (r.status !== "laest") throw new Error();
    const k = kontroller({ ...r.udtraek, opgave: "Se venligst på det" }, { ...mail, subject: "Rek. 140095" }, tenant);
    expect(k.sikker).toBe(false);
    expect(k.fejl.join()).toMatch(/Kan ikke afgøre/);
  });
});

describe("Barfoeds skærmbilleder afvises, når de ikke er sikre", () => {
  type Ret = (m: MailInput) => void;
  const erstat = (i: number, felt: "text" | "kontrolTekst", fra: string, til: string): Ret => (m) => {
    expect(m.attachments[i]![felt]).toContain(fra);
    m.attachments[i]![felt] = m.attachments[i]![felt]!.replaceAll(fra, til);
  };
  it.each<[string, Ret, string]>([
    ["husnummeret er læst forskelligt", erstat(1, "text", "Testergade 51", "Testergade 57"), "Tallene på billedet"],
    ["telefonnummeret er læst forskelligt", erstat(0, "kontrolTekst", "20 00 00 04", "20 00 00 09"), "Tallene på billedet"],
    ["et ciffer i telefonnummeret mangler", erstat(0, "text", "20 00 00 04", "20 00 00 0"), "Tallene på billedet"],
    ["kontrollæsningen mangler", (m) => delete m.attachments[1]!.kontrolTekst, "Tallene på billedet"],
    ["beskrivelsen er skåret af", erstat(1, "text", "Tildeling af opgave", ""), "Hele opgavens beskrivelse"],
    ["lejeren er en anden", erstat(0, "text", "Åse Prøve", "Bo Prøve"), "to forskellige lejere"],
    ["arbejdsstedet er et andet end lejerens", erstat(1, "text", "Åse Prøve\nTestergade", "Åse Prøve\nAndengade"), "ikke ens"],
    ["der er to opgaver", (m) => m.attachments.push({ ...m.attachments[1]! }), "flere opgaver"],
    ["der er to rekvisitionsnumre", (m) => (m.body += "\nRekv. nr. 51840"), "flere rekvisitionsnumre"],
    ["emnet har en anden adresse", (m) => (m.subject = "Korsgade 4 / Testergade 51"), "en anden adresse"],
    ["der også er en PDF", (m) => m.attachments.push({ filename: "x.pdf", contentType: "application/pdf", text: "x" }), "to forskellige rekvisitioner"],
  ])("%s", (_navn, ret, aarsag) => {
    const m = fixture("barfoed-51839");
    ret(m);
    expect(laesMedRegler(m, tenant)).toMatchObject({ status: "ingen_regel", aarsag: expect.stringContaining(aarsag) });
  });
});
