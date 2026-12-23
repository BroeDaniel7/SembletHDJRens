import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import type { ClaudeSvar } from "../src/claude/svar.js";
import type { ReserveSvar } from "../src/claude/reserve.js";
import { GraphKlient } from "../src/graph/klient.js";
import { MinubaKlient } from "../src/minuba/klient.js";
import { LoginFejl } from "../src/oauth.js";
import { loadTenant } from "../src/tenant.js";
import { aabnDb, type Db } from "../src/worker/db.js";
import { koer, MAKS_FORSOEG, tilLog, type KoerselLog } from "../src/worker/koer.js";
import { Lager, type Tilstand } from "../src/worker/lager.js";
import { bilag, FalskGraph, FalskMinuba, mail, svar, type Raekke } from "./falske.js";

const grund = loadTenant("config/tenants/hdj.json");
const AB = JSON.parse(readFileSync("fixtures/mail/ab-140095.json", "utf8"));
const TILSTANDE = { skygge: ["toer", "laes"], test: ["testkunde", "skriv"], kladde: ["kladde", "skriv"] } as const;

let db: Db;
// Én database til alle testene, for den er et par sekunder om at starte. Den tømmes før hver test. GitHub Actions bruger en rigtig Postgres.
beforeAll(async () => {
  db = await aabnDb(process.env.TEST_DATABASE_URL, "memory://");
}, 30_000);
beforeEach(async () => void (await db.query("truncate mails, beskeder, driftsfejl")));
afterAll(() => db.luk());

const abMail = (over: Raekke = {}) => mail({ subject: AB.subject, from: { emailAddress: { address: "jh@abodense.dk" } }, body: { content: AB.body }, bilag: [bilag()], ...over });
const ukendtMail = () =>
  mail({ subject: "Stoppet afløb", from: { emailAddress: { address: "kontor@nyboligforening.dk" } }, body: { content: "Rekv. 4711. Testgade 4, 5800 Nyborg" } });
const SVAR: ClaudeSvar = {
  rekvNr: "4711", rekvDato: null, opgave: "Stoppet afløb", adresse: { gade: "Testgade", nr: "4", etage: null, postnr: "5800", by: "Nyborg" }, adresseRaa: null,
  lejer: null, lejerTelefoner: [], lejerMail: null, lejemaal: null, bestiltAf: "Kontoret", bestillerMail: null, ean: null, fakturaTil: null,
  kundeNavn: "Ny Boligforening", erRensesag: true, antalSager: 1, tvivl: [],
};
const medNyKunde = {
  ...grund,
  kunder: [...grund.kunder, { ...grund.kunder[0]!, noegle: "ny", navn: "Ny Boligforening", afsendere: ["@nyboligforening.dk"], format: null, rekvMoenster: "^\\d{4}$" }],
};

function opsaet(tilstand: Tilstand = "kladde") {
  const g = new FalskGraph();
  const m = new FalskMinuba();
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

  it("i test røres kundernes egne mails ikke, og en videresendt mail lander på testkunden", async () => {
    const { g, m, k, sendt } = opsaet("test");
    const videresendt = abMail({ from: { emailAddress: { address: "Daniel@hdjke.dk" } }, body: { content: "Fra: JH <jh@abodense.dk>\nEmne: x" } });
    g.mails = [abMail(), videresendt];
    await koer(k);
    expect(m.ordrer).toHaveLength(1);
    expect(m.ordrer[0]!.clientId.toLowerCase()).toBe(grund.testkunde.minubaId.toLowerCase());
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
