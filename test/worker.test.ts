import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import type { ClaudeSvar } from "../src/claude/svar.js";
import type { ReserveSvar } from "../src/claude/reserve.js";
import { GraphKlient } from "../src/graph/klient.js";
import { MinubaKlient } from "../src/minuba/klient.js";
import { kunderITekst } from "../src/minuba/kunder.js";
import { LoginFejl } from "../src/oauth.js";
import { loadTenant } from "../src/tenant.js";
import { meldLiv } from "../src/worker/alarm.js";
import { aabnDb, type Db } from "../src/worker/db.js";
import { koer, MAKS_FORSOEG, tilLog, type KoerselLog } from "../src/worker/koer.js";
import { Lager, type Tilstand } from "../src/worker/lager.js";
import { bilag, FalskGraph, FalskMinuba, mail, svar, type Raekke } from "./falske.js";

const grund = loadTenant("config/tenants/hdj.json");
const AB = JSON.parse(readFileSync("fixtures/mail/ab-140095.json", "utf8"));
const TILSTANDE = { skygge: ["toer", "laes"], test: ["test", "skriv"], kladde: ["kladde", "skriv"] } as const;

const AB_ID = grund.kunder.find((k) => k.noegle === "ab")!.minubaId.toLowerCase();

let db: Db;
// Én database til alle testene, for den er et par sekunder om at starte. Den tømmes før hver test. GitHub Actions bruger en rigtig Postgres.
beforeAll(async () => {
  db = await aabnDb(process.env.TEST_DATABASE_URL, "memory://");
}, 30_000);
beforeEach(async () => void (await db.query("truncate mails, beskeder, driftsfejl")));
afterAll(() => db.luk());

const abMail = (over: Raekke = {}) => mail({ subject: AB.subject, from: { emailAddress: { address: "jh@abodense.dk" } }, body: { content: AB.body }, bilag: [bilag()], ...over });
const ukendtMail = () =>
  mail({ subject: "Stoppet afløb", from: { emailAddress: { address: "kontor@nyboligforening.dk" } }, body: { content: "Rekv. 4711. Testgade 4, 5800 Nyborg\nHilsen Ny Boligforening" } });
const SVAR: ClaudeSvar = {
  rekvNr: "4711", rekvDato: null, opgave: "Stoppet afløb", adresse: { gade: "Testgade", nr: "4", etage: null, postnr: "5800", by: "Nyborg" }, adresseRaa: null,
  lejer: null, lejerTelefoner: [], lejerMail: null, lejemaal: null, bestiltAf: "Kontoret", bestillerMail: null, ean: null, fakturaTil: null,
  kundeNavn: "Ny Boligforening", erRensesag: true, antalSager: 1, tvivl: [],
};
const medNyKunde = {
  ...grund,
  kunder: [...grund.kunder, { ...grund.kunder[0]!, noegle: "ny", navn: "Ny Boligforening", afsendere: ["@nyboligforening.dk"], format: null, rekvMoenster: "^\\d{4}$" }],
};

const klient = (navn: string, over: Raekke = {}) => ({ id: `K-${navn}`, name: navn, clientNumber: "900", lastUsedContactAddressId: `A-${navn}`, deleted: false, ...over });

function opsaet(tilstand: Tilstand = "kladde") {
  const g = new FalskGraph();
  const m = new FalskMinuba();
  // To med samme navn: kunden er nævnt, så Claude spørges, men et menneske skal vælge.
  m.kunder = [klient("Ny Boligforening"), klient("Ny Boligforening", { id: "K2", clientNumber: "902" })];
  const log: KoerselLog[] = [];
  const login = { accessToken: vi.fn(async () => "adgang"), glem: vi.fn() };
  const [mt, gt] = TILSTANDE[tilstand];
  const k = {
    tenant: grund,
    lager: new Lager(db, tilstand),
    graph: new GraphKlient({ login, postkasse: "spuling@hdjke.dk", egneDomaener: grund.egneDomaener, tilstand: gt, log: () => {}, fetch: g.fetch, pause: async () => {} }),
    minuba: new MinubaKlient({ login, tilstand: mt, log: () => {}, fetch: m.fetch, pause: async () => {} }),
    reserve: null as { spoerg: () => Promise<ReserveSvar> } | null,
    log: (l: KoerselLog) => void log.push(l),
    pdfTekst: async () => AB.attachments[0].text as string,
  };
  const sendt = () => g.kald.filter((x) => x.sti === "/me/sendMail").map((x) => x.body.message);
  const raekke = async () => (await db.query<Raekke>("select * from mails order by oprettet"))[0]!;
  return { g, m, k, log, login, sendt, raekke };
}

describe("en sikker rekvisition", () => {
  it("bliver til en kladde med besked og flyttes, og kun én gang", async () => {
    const { g, m, k, sendt, raekke } = opsaet();
    g.mails = [abMail()];
    await koer(k);
    await koer(k);
    expect(m.skrevet("Order")).toHaveLength(1);
    expect(m.filer).toHaveLength(1);
    expect(sendt().map((x) => x.subject)).toEqual([expect.stringMatching(/^Ny rensesag \d+: Testvej 10/)]);
    expect(g.mails[0]).toMatchObject({ parentFolderId: "BEH", isRead: true });
    expect(await raekke()).toMatchObject({ status: "faerdig", vej: "regel", kunde: "ab", rekv_nr: "140095" });
  });

  it("behandles heller ikke igen, når den bliver lagt tilbage i indbakken", async () => {
    const { g, m, k } = opsaet();
    g.mails = [abMail()];
    await koer(k);
    g.mails[0]!.parentFolderId = "IND";
    await koer(k);
    expect(m.skrevet("Order")).toHaveLength(1);
  });

  it("den samme rekvisition i en ny mail er en dublet", async () => {
    const { g, m, k, sendt, log } = opsaet();
    g.mails = [abMail(), abMail()];
    await koer(k);
    expect(m.skrevet("Order")).toHaveLength(1);
    expect(sendt()).toHaveLength(1);
    expect(log.map((l) => l.handling)).toEqual(["oprettet_regel", "dublet"]);
    expect(g.mails.every((x) => x.parentFolderId === "BEH")).toBe(true);
  });

  it("i skygge ændres intet, og mailen kan behandles i drift bagefter", async () => {
    const s = opsaet("skygge");
    s.g.mails = [abMail()];
    await koer(s.k);
    expect(s.log.map((l) => l.handling)).toEqual(["ville_oprette_regel"]);
    expect([...s.g.aendringer(), ...s.m.skrevet()]).toEqual([]);
    const d = opsaet("kladde");
    d.g.mails = s.g.mails;
    await koer(d.k);
    expect(d.m.skrevet("Order")).toHaveLength(1);
  });

  it("i test bliver kundernes mails til testsager på den rigtige kunde, men bliver liggende ulæste til kontoret, og behandles kun én gang", async () => {
    const { g, m, k, sendt } = opsaet("test");
    g.mails = [abMail()];
    await koer(k);
    await koer(k);
    expect(m.ordrer.map((o) => o.clientId.toLowerCase())).toEqual([AB_ID]);
    expect(m.ordrer[0]!.name).toMatch(/^TEST /);
    expect(sendt()).toHaveLength(1);
    expect(sendt()[0].subject).toMatch(/^TEST: Ny rensesag/);
    expect(sendt()[0].body.content).toMatch(/^Dette er en test/);
    expect(sendt()[0].toRecipients.map((x: Raekke) => x.emailAddress.address)).toEqual(["daniel@hdjke.dk"]);
    expect(g.mails[0]).toMatchObject({ parentFolderId: "IND" });
    expect(g.mails[0]!.isRead).not.toBe(true);
  });

  it("i test giver en gammel rekvisition fra en testafsender en testsag på den rigtige kunde, og anden gang en dublet", async () => {
    const { g, m, k, sendt } = opsaet("test");
    const fraDaniel = () => abMail({ from: { emailAddress: { address: "daniel@hdjke.dk" } }, body: { content: "Fra: JH <jh@abodense.dk>\nEmne: x" } });
    m.ordrer = [{ id: "KONTOR", orderNumber: 25480, state: "COMPLETED", clientId: AB_ID, name: "22/12-26", reqno: "140095" }];
    g.mails = [fraDaniel()];
    await koer(k);
    expect(m.ordrer).toHaveLength(2);
    expect(sendt()[0].body.content).toContain("Kontoret har allerede oprettet rekvisitionen som sag 25480");
    g.mails.push(fraDaniel());
    await koer(k);
    expect(m.ordrer).toHaveLength(2);
    expect(sendt()[1].subject).toBe(`TEST: Dublet: rekvisition 140095 findes allerede som sag ${m.ordrer[1]!.orderNumber}`);
    expect(g.mails.map((x) => x.parentFolderId)).toEqual(["BEH", "BEH"]);
  });

  it("i test er kundens egen mail en dublet, når kontoret har oprettet sagen", async () => {
    const { g, m, k, sendt } = opsaet("test");
    m.ordrer = [{ id: "KONTOR", orderNumber: 25480, state: "COMPLETED", clientId: AB_ID, name: "22/12-26", reqno: "140095" }];
    g.mails = [abMail()];
    await koer(k);
    expect(m.ordrer).toHaveLength(1);
    expect(sendt()[0].subject).toMatch(/^TEST: Dublet/);
  });

  it("en testsag på kunden stopper ikke den rigtige sag i drift", async () => {
    const t = opsaet("test");
    t.g.mails = [abMail()];
    await koer(t.k);
    const d = opsaet("kladde");
    d.m.ordrer = t.m.ordrer;
    d.g.mails = t.g.mails;
    await koer(d.k);
    expect(d.m.ordrer.map((o) => /^TEST /.test(o.name))).toEqual([true, false]);
  });

  it("med kun testafsendere røres kundernes mails ikke, og en videresendt mail lander på den rigtige kunde", async () => {
    const { g, m, k, sendt } = opsaet("test");
    const videresendt = abMail({ from: { emailAddress: { address: "Daniel@hdjke.dk" } }, body: { content: "Fra: JH <jh@abodense.dk>\nEmne: x" } });
    g.mails = [abMail(), videresendt];
    await koer({ ...k, kunTestAfsendere: true });
    expect(m.ordrer).toHaveLength(1);
    expect(m.ordrer[0]!.clientId.toLowerCase()).toBe(AB_ID);
    expect(sendt()[0].subject).toMatch(/^TEST: Ny rensesag/);
    expect(g.mails.map((x) => x.parentFolderId)).toEqual(["IND", "BEH"]);
  });
});

describe("indsæt i Claude", () => {
  const citat = (emne: string, tekst: string) => mail({ subject: `SV: ${emne}`, from: { emailAddress: { address: "daniel@hdjke.dk" } }, body: { content: tekst } });

  it("spørger én gang på mail, og svaret fører til godkendelse af kunden og derefter til sagen", async () => {
    const { g, m, k, sendt, raekke } = opsaet();
    g.mails = [ukendtMail()];
    await koer(k);
    await koer(k);
    expect(sendt()).toHaveLength(1);
    const spm = sendt()[0];
    expect(spm.subject).toMatch(/^Indsæt i Claude \[[0-9a-f]{8}\]/);
    expect(spm.replyTo).toEqual([{ emailAddress: { address: "spuling@hdjke.dk" } }]);
    expect(await raekke()).toMatchObject({ status: "venter_claude" });

    g.mails.push(citat(spm.subject, `${JSON.stringify(SVAR)}\n\n${spm.body.content}`));
    await koer(k);
    await koer(k);
    expect(sendt().map((x) => x.subject)).toEqual([spm.subject, "Ny kunde skal godkendes: Stoppet afløb"]);
    expect(g.mails.map((x) => x.parentFolderId)).toEqual(["IND", "BEH"]);
    expect(await raekke()).toMatchObject({ status: "venter_kunde", vej: "ny_kunde" });
    expect(m.skrevet()).toEqual([]);

    await koer({ ...k, tenant: medNyKunde });
    expect(m.skrevet("Order")).toHaveLength(1);
    expect(sendt()[2].subject).toMatch(/^Ny rensesag/);
    expect(await raekke()).toMatchObject({ status: "faerdig", vej: "claude", kunde: "ny", claude_svar: null });
  });

  it("beder om svaret igen, når det ikke kan læses", async () => {
    const { g, k, sendt, raekke } = opsaet();
    g.mails = [ukendtMail()];
    await koer(k);
    g.mails.push(citat(sendt()[0].subject, "Det kan jeg ikke"));
    await koer(k);
    expect(sendt()[1].subject).toMatch(/svaret kunne ikke læses$/);
    g.mails.push(citat(sendt()[1].subject, JSON.stringify(SVAR)));
    await koer(k);
    expect(await raekke()).toMatchObject({ status: "venter_kunde" });
  });

  it("tager ikke imod svar fra andre", async () => {
    const { g, k, sendt } = opsaet();
    g.mails = [ukendtMail()];
    await koer(k);
    g.mails.push({ ...citat(sendt()[0].subject, JSON.stringify(SVAR)), from: { emailAddress: { address: "fremmed@example.com" } } });
    await koer(k);
    const [r] = await db.query<Raekke>("select status from mails where claude_ref = $1", [/\[(.{8})\]/.exec(sendt()[0].subject)![1]]);
    expect(r!.status).toBe("venter_claude");
  });

  it("bruger API'et, når der er en nøgle, og kun én gang pr. mail", async () => {
    const { g, k, sendt } = opsaet();
    const spoerg = vi.fn(async (): Promise<ReserveSvar> => ({ status: "svar", svar: SVAR }));
    g.mails = [ukendtMail()];
    for (let i = 0; i < 3; i++) await koer({ ...k, reserve: { spoerg } });
    expect(spoerg).toHaveBeenCalledTimes(1);
    expect(sendt().map((x) => x.subject)).toEqual(["Ny kunde skal godkendes: Stoppet afløb"]);
  });

  it("går til manuel behandling, når Claude er nede", async () => {
    const { g, k, sendt, raekke } = opsaet();
    g.mails = [ukendtMail()];
    await koer({ ...k, reserve: { spoerg: async () => ({ status: "intet_svar", aarsag: "Claude kunne ikke bruges (HTTP 529)" }) } });
    expect(sendt()[0].body.content).toContain("HTTP 529");
    expect(g.mails[0]).toMatchObject({ parentFolderId: "IND", isRead: false });
    expect(await raekke()).toMatchObject({ status: "faerdig", vej: "manuel" });
  });

  it("opgiver en ventende sag efter 30 dage og sletter Claudes svar", async () => {
    const { g, k, raekke } = opsaet();
    g.mails = [ukendtMail()];
    await koer({ ...k, reserve: { spoerg: async () => ({ status: "svar", svar: SVAR }) } });
    expect((await raekke()).claude_svar).toMatchObject({ rekvNr: "4711" });
    await db.query("update mails set oprettet = now() - interval '31 days'");
    await koer(k);
    expect(await raekke()).toMatchObject({ status: "faerdig", claude_svar: null });
  });
});

describe("Jespers mails", () => {
  it("har altid Daniel som Cc, og Daniels egne har ingen kopi", async () => {
    const modtagere = async (til: string) => {
      await db.query("truncate mails, beskeder, driftsfejl");
      const { k, g, sendt } = opsaet();
      g.mails = [ukendtMail()];
      await koer({ ...k, tenant: { ...grund, claudeReserve: false, nyKundeTil: [til], manuelBehandlingTil: til } });
      const adresser = (l: Raekke[] = []) => l.map((x) => x.emailAddress.address);
      return sendt().map((x) => [adresser(x.toRecipients), adresser(x.ccRecipients)]);
    };
    expect(await modtagere("jesper")).toEqual([[["jesper@hdjke.dk"], ["daniel@hdjke.dk"]]]);
    expect(await modtagere("daniel")).toEqual([[["daniel@hdjke.dk"], []]]);
  });
});

describe("en kunde, som kun Minuba kender", () => {
  const medSvar = (over: Partial<ClaudeSvar> = {}) => ({ spoerg: async (): Promise<ReserveSvar> => ({ status: "svar", svar: { ...SVAR, ...over } }) });

  it("får sagen oprettet med en note om at kontrollere kunden", async () => {
    const { g, m, k, sendt, raekke } = opsaet();
    m.kunder = [klient("Anden Forening"), klient("NY BOLIGFORENING A/S")];
    g.mails = [ukendtMail()];
    await koer({ ...k, reserve: medSvar() });
    expect(m.ordrer).toHaveLength(1);
    expect(m.ordrer[0]).toMatchObject({ clientId: "K-NY BOLIGFORENING A/S", reqno: "4711", state: "ORDER_DRAFT" });
    expect(m.ordrer[0]!.description).toContain("fundet i Minuba på navnet: NY BOLIGFORENING A/S");
    expect(sendt().map((x) => x.subject)).toEqual([expect.stringMatching(/^Ny rensesag/)]);
    expect(await raekke()).toMatchObject({ status: "faerdig", vej: "claude", kunde: "minuba:900" });
  });

  it("i test bliver sagen lagt på den kunde, der er fundet i Minuba", async () => {
    const { g, m, k } = opsaet("test");
    m.kunder = [klient("Ny Boligforening")];
    g.mails = [{ ...ukendtMail(), from: { emailAddress: { address: "daniel@hdjke.dk" } }, body: { content: "Fra: x <kontor@nyboligforening.dk>\nRekv. 4711. Testgade 4, 5800 Nyborg\nNy Boligforening" } }];
    await koer({ ...k, reserve: medSvar() });
    expect(m.ordrer.map((o) => o.clientId.toLowerCase())).toEqual(["k-ny boligforening"]);
  });

  it("findes den flere gange, afgør mailadressen i Minuba det, og ellers et menneske", async () => {
    const a = opsaet();
    a.m.kunder = [klient("Ny Boligforening"), klient("Ny Boligforening ApS", { clientNumber: "901" })];
    a.g.mails = [ukendtMail()];
    await koer({ ...a.k, reserve: medSvar() });
    expect(a.m.skrevet()).toEqual([]);
    expect(a.sendt()[0].subject).toMatch(/^Ny kunde skal godkendes/);
    expect(a.sendt()[0].body.content).toContain("- Ny Boligforening ApS (kundenr. 901)");
    a.m.adresser = [{ id: "A-Ny Boligforening ApS", email: "Faktura@nyboligforening.dk" }];
    await koer(a.k);
    expect(a.m.ordrer.map((o) => o.clientId)).toEqual(["K-NY BOLIGFORENING APS"]);
  });

  it("et personnavn fra en privat mailadresse er ikke nok", async () => {
    const { g, m, k, sendt } = opsaet();
    m.kunder = [klient("Test Testesen")];
    g.mails = [{ ...ukendtMail(), from: { emailAddress: { name: "Test Testesen", address: "test@gmail.com" } } }];
    await koer({ ...k, reserve: medSvar({ kundeNavn: "Test Testesen" }) });
    expect(m.skrevet()).toEqual([]);
    expect(sendt()[0].body.content).toContain("- Test Testesen (kundenr. 900)");
  });

  it("opretter sagen, når kunden senere bliver oprettet i Minuba", async () => {
    const { g, m, k, sendt, raekke } = opsaet();
    const reserve = { spoerg: vi.fn(medSvar().spoerg) };
    m.kunder = [klient("Anden Forening"), klient("Nyborg"), klient("Boligforening")];
    g.mails = [ukendtMail()];
    await koer({ ...k, reserve });
    await koer({ ...k, reserve });
    // Minuba er spurgt først, og kunden er ikke nævnt. Så spørges Claude ikke.
    expect(reserve.spoerg).not.toHaveBeenCalled();
    expect(sendt().map((x) => x.subject)).toEqual(["Ny kunde skal godkendes: Stoppet afløb"]);
    expect(sendt()[0].body.content).toContain("Hilsen Ny Boligforening");
    expect(await raekke()).toMatchObject({ status: "venter_kunde", vej: "ny_kunde" });
    m.kunder = [klient("Ny Boligforening")];
    await koer({ ...k, reserve });
    expect(m.ordrer).toHaveLength(1);
  });

  it("er kunden stadig ukendt efter Claudes svar, får et menneske besked om det", async () => {
    const { g, m, k, sendt } = opsaet();
    const kunder = m.kunder;
    m.kunder = [];
    g.mails = [ukendtMail()];
    await koer({ ...k, reserve: medSvar() });
    m.kunder = kunder;
    for (let i = 0; i < 2; i++) await koer({ ...k, reserve: medSvar() });
    expect(sendt()).toHaveLength(2);
    expect(sendt()[1].body.content).toContain("- Ny Boligforening (kundenr. 902)");
  });

  it("en mail, der venter på Claude fra før, bliver også slået op", async () => {
    const { g, m, k, raekke } = opsaet();
    g.mails = [ukendtMail()];
    await koer(k);
    expect(await raekke()).toMatchObject({ status: "venter_claude" });
    m.kunder = [];
    await koer(k);
    expect(await raekke()).toMatchObject({ status: "venter_kunde", vej: "ny_kunde" });
  });

  it("Claude spørges, når en PDF ikke har tekst, for så kan intet udelukkes", async () => {
    const { g, m, k } = opsaet();
    const reserve = { spoerg: vi.fn(medSvar().spoerg) };
    m.kunder = [];
    g.mails = [{ ...ukendtMail(), bilag: [bilag()] }];
    await koer({ ...k, reserve, pdfTekst: async () => "" });
    expect(reserve.spoerg).toHaveBeenCalledTimes(1);
  });

  it("har reglerne læst fakturamodtageren, findes kunden i Minuba uden Claude", async () => {
    const { g, m, k, sendt } = opsaet();
    const pdfTekst = async () => (AB.attachments[0].text as string).replace("ARBEJDERNES BOLIGFORENING", "TEST BOLIGFORENING       ");
    m.kunder = [];
    g.mails = [abMail({ subject: "Rek. 140095" })];
    await koer({ ...k, pdfTekst });
    expect(sendt()[0].body.content).toContain("Kunde ifølge rekvisitionen: TEST BOLIGFORENING");
    m.kunder = [klient("Test Boligforening")];
    await koer({ ...k, pdfTekst });
    expect(m.ordrer.map((o) => o.clientId)).toEqual(["K-TEST BOLIGFORENING"]);
  });

  it("uden rekv.nr. oprettes sagen, men en ny ordre på samme adresse går til et menneske", async () => {
    const { g, m, k, sendt } = opsaet();
    m.kunder = [klient("Ny Boligforening")];
    g.mails = [ukendtMail(), ukendtMail()];
    await koer({ ...k, reserve: medSvar({ rekvNr: null }) });
    expect(m.ordrer).toHaveLength(1);
    expect(sendt().map((x) => x.subject)).toEqual([expect.stringMatching(/^Ny rensesag/), "Manuel behandling: Stoppet afløb"]);
    expect(sendt()[1].body.content).toContain(`allerede ordre ${m.ordrer[0]!.orderNumber} på samme adresse`);
  });

  it("er kunden på listen i forvejen, skal nummeret ligne kundens numre", async () => {
    const { g, m, k, sendt } = opsaet();
    const ab = grund.kunder.find((x) => x.noegle === "ab")!;
    m.kunder = [klient(ab.navn, { id: ab.minubaId }), klient(ab.navn), klient("Ny Boligforening")];
    g.mails = [ukendtMail()];
    await koer({ ...k, reserve: medSvar({ kundeNavn: ab.navn }) });
    expect(m.skrevet()).toEqual([]);
    expect(sendt()[0].body.content).toContain("Rekvisitionsnummeret 4711 ligner ikke");
  });
});

it("en privatperson findes på navn og adresse, uanset hvilken mailadresse der er brugt", async () => {
  const { g, m, k } = opsaet();
  m.kunder = [{ id: "K1", name: "Test Testesen", clientNumber: "900", lastUsedContactAddressId: "A1", deleted: false }];
  m.adresser = [{ id: "A1", streetAddress: "Testgade 4", postCode: "5800" }];
  g.mails = [{ ...ukendtMail(), from: { emailAddress: { name: "Test Testesen", address: "helt.andet@gmail.com" } } }];
  await koer({ ...k, reserve: { spoerg: async () => ({ status: "svar", svar: { ...SVAR, kundeNavn: "Test Testesen" } }) } });
  expect(m.ordrer.map((o) => o.clientId)).toEqual(["K1"]);
});

it("en testafsender uden for egne domæner kan videresende, også i flere led", async () => {
  const { g, m, k, log } = opsaet("test");
  const kaede = "From: Test <test@gmail.com>\nFrom: Jesper <jesper@hdjke.dk>\nFra: JH <jh@abodense.dk>\nEmne: x";
  const videresendt = () => abMail({ from: { emailAddress: { address: "test@gmail.com" } }, body: { content: kaede } });
  g.mails = [videresendt()];
  await koer({ ...k, kunTestAfsendere: true });
  expect(log).toEqual([expect.objectContaining({ handling: "sprunget_over", antal: 1 })]);
  await koer({ ...k, tenant: { ...grund, testAfsendere: ["test@gmail.com"], videresendere: ["test@gmail.com"] } });
  expect(m.ordrer).toHaveLength(1);
});

it("gemmer mailteksten på sagen, når rekvisitionen ikke er en fil", async () => {
  const { g, m, k } = opsaet();
  const sab = JSON.parse(readFileSync("fixtures/mail/sab-R115260066.json", "utf8"));
  g.mails = [mail({ subject: sab.subject, from: { emailAddress: { address: "noreply@sab.dk" } }, body: { content: sab.body } })];
  await koer(k);
  expect(m.filer.map((f) => f.name)).toEqual(["rekvisition.txt"]);
});

describe("fejl og afbrydelser", () => {
  it("svarer Minuba ikke ved oprettelsen, gøres den samme kladde færdig næste gang", async () => {
    const { g, m, k, sendt } = opsaet();
    g.mails = [abMail()];
    const rigtig = m.fetch;
    let brudt = false;
    const klient = new MinubaKlient({
      login: { accessToken: async () => "a", glem: () => {} }, tilstand: "kladde", log: () => {}, pause: async () => {},
      fetch: (async (url: string, init: RequestInit) => {
        const r = await rigtig(url, init);
        if (init.method === "POST" && url.endsWith("/Order") && !brudt) {
          brudt = true;
          throw new TypeError("fetch failed");
        }
        return r;
      }) as unknown as typeof fetch,
    });
    await koer({ ...k, minuba: klient });
    expect(m.ordrer).toHaveLength(1);
    expect(m.filer).toHaveLength(0);
    await koer({ ...k, minuba: klient });
    expect(m.ordrer).toHaveLength(1);
    expect(m.filer).toHaveLength(1);
    expect(sendt().map((x) => x.subject)).toEqual(["Fejl i sagsopretteren", expect.stringMatching(/^Ny rensesag/)]);
  });

  it("fejler vedhæftningen, fortsættes der på samme sag", async () => {
    const { g, m, k, raekke } = opsaet();
    g.mails = [abMail()];
    m.greb = (metode, sti) => (metode === "POST" && sti === "File" ? svar({}, 503) : undefined);
    await koer(k);
    expect((await raekke()).ordre_id).toBeTruthy();
    m.greb = () => undefined;
    await koer(k);
    expect(m.ordrer).toHaveLength(1);
    expect(await raekke()).toMatchObject({ status: "faerdig" });
  });

  it("sender ikke beskeden igen, når det er uvist, om den kom afsted", async () => {
    const { g, m, k, sendt, raekke } = opsaet();
    g.mails = [abMail()];
    g.greb = (_metode, sti) => (sti === "/me/sendMail" ? svar({}, 503) : undefined);
    await koer(k);
    g.greb = () => undefined;
    g.mails[0]!.parentFolderId = "IND";
    await koer(k);
    expect(sendt().filter((x) => x.subject.startsWith("Ny rensesag"))).toHaveLength(1);
    expect(m.ordrer).toHaveLength(1);
    expect(await raekke()).toMatchObject({ status: "faerdig" });
  });

  it("melder den samme fejl én gang og giver mailen til et menneske, når nye forsøg ikke hjælper", async () => {
    const { g, m, k, sendt, raekke } = opsaet();
    g.mails = [abMail()];
    m.greb = () => svar({}, 503);
    for (let i = 0; i < MAKS_FORSOEG + 2; i++) await koer(k);
    expect(sendt().map((x) => x.subject)).toEqual(["Fejl i sagsopretteren", expect.stringMatching(/^Fejl: Rek/)]);
    expect(m.skrevet()).toEqual([]);
    expect(await raekke()).toMatchObject({ status: "faerdig", vej: "fejl" });
  });

  it("en fejl i én mail stopper ikke den næste", async () => {
    const { g, m, k } = opsaet();
    g.mails = [ukendtMail(), abMail()];
    await koer({ ...k, reserve: { spoerg: async () => Promise.reject(new Error("uventet")) } });
    expect(m.ordrer).toHaveLength(1);
  });

  it("stopper kørslen og melder det, når Minuba afviser login", async () => {
    const { g, k, sendt } = opsaet();
    g.mails = [abMail(), abMail()];
    const minuba = new MinubaKlient({ login: { accessToken: async () => Promise.reject(new LoginFejl("Minuba afviste login (HTTP 400)", true)), glem: () => {} }, tilstand: "kladde", log: () => {} });
    await expect(koer({ ...k, minuba })).rejects.toThrow(LoginFejl);
    await expect(koer({ ...k, minuba })).rejects.toThrow(LoginFejl);
    expect(sendt().map((x) => x.subject)).toEqual(["Fejl i sagsopretteren"]);
  });
});

it("loggen og databasen har ingen citater eller mailadresser fra mailen", async () => {
  expect(tilLog(['Rekvisitionsnummeret 1 står ikke i emnet "vedr. Anna Hansen"', "Claude er i tvivl: Anna bor der ikke", "afsenderen (anna@x.dk) er ukendt"])).toBe(
    'Rekvisitionsnummeret 1 står ikke i emnet "…"; Claude er i tvivl; afsenderen (…@x.dk) er ukendt',
  );
});

it("finder kun kunder, der er nævnt som kunde, og ikke lejere, HDJ eller almene ord", () => {
  const navne = ["Ejerforeningen Prøvevej 3", "KB BYG A/S", "Anna Hansen", "Bo Test", "HDJ Kloak & Entreprenør ApS", "Ejerforeningen", "Prøve", "TDC", "Odense Kommune"];
  const tekst = "Ejerforeningen Prøvevej 3, 5000 Odense\nLejer: Anna Hansen\nTil HDJ Kloak & Entreprenør ApS\nKB Byg\nPrøve opgave for ejerforeningen";
  expect(kunderITekst(navne.map((n) => klient(n)), tekst, "Bo Test", grund).map((x) => x.name)).toEqual(["Ejerforeningen Prøvevej 3", "KB BYG A/S", "Bo Test"]);
});

it("Barfoeds skærmbilleder bliver til en sag uden Claude, også når Minuba komprimerer dem", async () => {
  const { g, m, k, log, raekke } = opsaet();
  const b = JSON.parse(readFileSync("fixtures/mail/barfoed-51839.json", "utf8"));
  const billeder = [0, 1].map((i) => bilag({ name: `image00${i}.jpg`, contentType: "image/jpeg", isInline: true, indhold: new Uint8Array([i, 0, 0, 0]) }));
  g.mails = [mail({ subject: b.subject, from: { emailAddress: { name: "Jim Test", address: "jt@barfoedgroup.dk" } }, body: { content: b.body }, bilag: billeder })];
  const ocr = { ...k, ocrTekst: async (x: Uint8Array) => ({ tekst: b.attachments[x[0]!].text, kontrol: b.attachments[x[0]!].kontrolTekst }) };
  // Det andet billede når ikke frem i første forsøg. Så må det første ikke komme på igen.
  let filkald = 0;
  m.greb = (metode, sti) => (metode === "POST" && sti === "File" && ++filkald === 2 ? svar({}, 503) : undefined);
  await koer(ocr);
  await koer(ocr);
  expect(log.map((l) => l.handling)).toEqual(["fejl", "driftsfejl", "oprettet_regel"]);
  expect(await raekke()).toMatchObject({ status: "faerdig", vej: "regel" });
  expect(m.ordrer[0]).toMatchObject({ reqno: "51839" });
  expect(m.filer).toHaveLength(2);
});

describe("livstegn til overvågningen", () => {
  it("gives kun, når alle fejl er set af et menneske", async () => {
    const { g, m, k, sendt } = opsaet();
    g.mails = [abMail()];
    expect(await koer(k)).toBe(true);

    // En fejl, Daniel har fået en mail om, er ikke skjult.
    await db.query("truncate mails");
    g.mails = [abMail()];
    m.greb = () => svar({}, 503);
    expect(await koer(k)).toBe(true);
    expect(sendt().map((x) => x.subject)).toContain("Fejl i sagsopretteren");

    // I skygge sendes ingen fejlmails.
    const skygge = opsaet("skygge");
    skygge.g.mails = [abMail()];
    skygge.m.greb = () => svar({}, 503);
    expect(await koer(skygge.k)).toBe(false);
  });

  it("logger aldrig adressen og stopper aldrig appen", async () => {
    const log = vi.fn();
    const url = "https://hc.example/hemmelig";
    await meldLiv("", log, vi.fn());
    await meldLiv(url, log, vi.fn(async () => new Response("OK")));
    expect(log).not.toHaveBeenCalled();
    await meldLiv(url, log, vi.fn(async () => new Response("", { status: 404 })));
    await meldLiv(url, log, vi.fn(async () => { throw new Error(url); }));
    expect(log).toHaveBeenCalledTimes(2);
    expect(JSON.stringify(log.mock.calls)).not.toContain("hemmelig");
  });
});
