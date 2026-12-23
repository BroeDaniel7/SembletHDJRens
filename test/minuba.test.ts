import { mkdtempSync, readFileSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { laesMedRegler } from "../src/mail/laes.js";
import { kontroller } from "../src/mail/kontrol.js";
import type { MailInput } from "../src/mail/types.js";
import { adresseNoegle, findEllerOpretAdresse } from "../src/minuba/adresse.js";
import { brugerMail } from "../src/minuba/brugere.js";
import { findDublet, sammeRekvNr, soegFra } from "../src/minuba/dublet.js";
import { MinubaFejl, MinubaKlient, type SkriveLog, type SkriveSti, type SkriveTilstand } from "../src/minuba/klient.js";
import { faerdiggoerSag, HalvfaerdigSag, opretSag, ordreLink, type SagInput } from "../src/minuba/sag.js";
import { MinubaLogin } from "../src/minuba/token.js";
import { MinubaAdresse, MinubaFil, MinubaOrdre } from "../src/minuba/typer.js";
import { FilTokenLager } from "../src/oauth.js";
import { loadTenant } from "../src/tenant.js";

const tenant = loadTenant("config/tenants/hdj.json");
// Svarene er optaget på testkunde 487 den 22. december 2026.
const optaget = JSON.parse(readFileSync("fixtures/minuba/svar.json", "utf8"));
const NU = new Date("2026-12-01T10:00:00Z");
const DANIEL = tenant.brugere.daniel!.minubaId;
const FAB = tenant.kunder.find((k) => k.noegle === "fab")!;
const AB = tenant.kunder.find((k) => k.noegle === "ab")!;
const HEDELUND = tenant.kunder.find((k) => k.noegle === "hedelund")!;

type Raekke = Record<string, any>;
const svar = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status });

/** Efterligner Minuba, som API'et opførte sig i testen: filtre på kunde og rekv.nr. ignoreres på ordrer, og der bladres med `start`. */
class FalskMinuba {
  ordrer: Raekke[] = [];
  adresser: Raekke[] = [];
  filer: Raekke[] = [];
  brugere: Raekke[] = [];
  kald: { metode: string; sti: string; p: URLSearchParams | FormData }[] = [];
  /** Kan overtage et kald. undefined = svar som normalt. */
  greb: (metode: string, sti: string) => Response | undefined = () => undefined;

  skrevet = (sti?: string) => this.kald.filter((k) => k.metode === "POST" && (!sti || k.sti === sti));

  fetch = (async (input: string, init: RequestInit) => {
    const url = new URL(input);
    const sti = url.pathname.replace("/api/1/", "");
    const metode = init.method!;
    const p = metode === "GET" ? url.searchParams : (init.body as URLSearchParams | FormData);
    this.kald.push({ metode, sti, p });
    const overtaget = this.greb(metode, sti);
    if (overtaget) return overtaget;
    if (metode === "POST") return this.opret(sti, p);
    if (Number(p.get("limit")) > 1000) return svar(optaget.afvist);
    const [felt, alle] = this.vaelg(sti, p as URLSearchParams);
    const start = Number(p.get("start") ?? 0);
    return svar({ success: "true", totalCount: alle.length, [felt]: alle.slice(start, start + Number(p.get("limit") ?? 100)) });
  }) as unknown as typeof fetch;

  private vaelg(sti: string, p: URLSearchParams): [string, Raekke[]] {
    const id = p.get("id")?.toLowerCase();
    if (sti === "User") return ["users", this.brugere];
    if (sti === "File") return ["file", this.filer.filter((f) => f.orderId === p.get("orderId"))];
    if (sti === "Address") return ["addresses", this.adresser.filter((a) => a.clientId?.toLowerCase() === p.get("clientId")?.toLowerCase())];
    if (id) return ["orders", this.ordrer.filter((o) => o.id.toLowerCase() === id)];
    const s = p.get("state");
    const navn: Record<string, string> = { orderDraft: "ORDER_DRAFT", completed: "COMPLETED", closed: "CLOSED", rejected: "REJECTED" };
    return ["orders", this.ordrer.filter((o) => (s ? o.state === navn[s] : !["CLOSED", "REJECTED"].includes(o.state)))];
  }

  private opret(sti: string, p: URLSearchParams | FormData): Response {
    const id = `NY-${sti}-${this.kald.length}`;
    const f = Object.fromEntries([...(p as FormData).entries()].filter(([, v]) => typeof v === "string"));
    if (sti === "Address") this.adresser.push({ ...f, id });
    if (sti === "Order") {
      const skabelon = optaget.ordre.orders[0];
      // Som i Minuba: kontaktadressen kopieres, og id'er kommer tilbage med store bogstaver.
      this.ordrer.push({ ...skabelon, ...f, id, clientId: String(f.clientId).toUpperCase(), contactAddressId: "KOPI", resources: p.getAll("userId").map((x) => ({ id: x })) });
    }
    if (sti === "File") this.filer.push({ id, name: f.name, orderId: f.orderId, size: ((p as FormData).get("file1") as File).size });
    return svar({ success: "true", entityid: id });
  }
}

function opsaet(tilstand: SkriveTilstand = "kladde") {
  const m = new FalskMinuba();
  const log: SkriveLog[] = [];
  const login = { accessToken: vi.fn(async () => "adgang"), glem: vi.fn() };
  const klient = new MinubaKlient({ login, tilstand, log: (l) => log.push(l), fetch: m.fetch, pause: async () => {} });
  return { m, log, login, klient };
}

function sag(navn: string): SagInput {
  const mail: MailInput = JSON.parse(readFileSync(`fixtures/mail/${navn}.json`, "utf8"));
  const r = laesMedRegler(mail, tenant);
  if (r.status !== "laest") throw new Error(r.aarsag);
  return {
    udtraek: r.udtraek,
    kontrol: kontroller(r.udtraek, mail, tenant),
    filer: [{ navn: "rekvisition.pdf", contentType: "application/pdf", indhold: new TextEncoder().encode("%PDF-1.4") }],
  };
}
const ordre = (o: Raekke): Raekke => ({ ...optaget.ordre.orders[0], ...o });

describe("optagede svar", () => {
  it("skemaerne passer til Minubas svar", () => {
    expect(MinubaOrdre.parse(optaget.ordre.orders[0])).toMatchObject({ orderNumber: 25706, state: "ORDER_DRAFT", resources: [{ id: DANIEL }] });
    expect(MinubaAdresse.parse(optaget.adresser.addresses[0]).streetAddress).toBe("Testvej 1");
    expect(MinubaFil.parse(optaget.filer.file[0])).toMatchObject({ name: "test-rekvisition æøå.pdf", size: 15 });
  });
});

describe("login", () => {
  const lager = (token = "gammelt") => ({ hent: vi.fn(async () => token), gem: vi.fn(async () => {}) });

  it("fornyer én gang ved samtidige kald og gemmer det nye refresh-token", async () => {
    const l = lager();
    const f = vi.fn(async (_url: string, _init: RequestInit) => svar({ access_token: "a1", refresh_token: "nyt", expires_in: 3600 }));
    const login = new MinubaLogin({ clientId: "id", clientSecret: "hem", lager: l, fetch: f as unknown as typeof fetch });
    expect(await Promise.all([login.accessToken(), login.accessToken()])).toEqual(["a1", "a1"]);
    expect(f).toHaveBeenCalledTimes(1);
    expect(l.gem).toHaveBeenCalledWith("nyt");
    const init = f.mock.calls[0]![1];
    expect((init.headers as Record<string, string>).Authorization).toBe(`Basic ${btoa("id:hem")}`);
    expect(String(init.body)).toBe("grant_type=refresh_token&refresh_token=gammelt");
  });

  it("fornyer igen, når tokenet er ved at udløbe", async () => {
    let nu = 0;
    const f = vi.fn(async () => svar({ access_token: `a${f.mock.calls.length}`, expires_in: 3600 }));
    const login = new MinubaLogin({ clientId: "id", clientSecret: "hem", lager: lager(), fetch: f as unknown as typeof fetch, nu: () => nu });
    expect(await login.accessToken()).toBe("a1");
    nu = 3_550_000;
    expect(await login.accessToken()).toBe("a2");
  });

  it("afvist login giver en fejl uden hemmeligheder", async () => {
    const f = async () => svar({ error: "invalid_grant", refresh_token: "gammelt" }, 400);
    const login = new MinubaLogin({ clientId: "id", clientSecret: "hem", lager: lager(), fetch: f as unknown as typeof fetch });
    await expect(login.accessToken()).rejects.toThrow(/^Minuba afviste login \(HTTP 400, invalid_grant\)$/);
  });

  it("filen vinder over start-tokenet og kan kun læses af ejeren", async () => {
    const sti = join(mkdtempSync(join(tmpdir(), "minuba-")), "under", "token");
    const l = new FilTokenLager(sti, "start", "MINUBA_REFRESH_TOKEN");
    expect(await l.hent()).toBe("start");
    await l.gem("nyt");
    expect(await new FilTokenLager(sti, "start", "MINUBA_REFRESH_TOKEN").hent()).toBe("nyt");
    if (process.platform !== "win32") expect(statSync(sti).mode & 0o777).toBe(0o600);
    await expect(new FilTokenLager("/findes/ikke", undefined, "MINUBA_REFRESH_TOKEN").hent()).rejects.toThrow(/MINUBA_REFRESH_TOKEN/);
  });
});

describe("klient", () => {
  it("bladrer med start og henter alle rækker", async () => {
    const { m, klient } = opsaet();
    m.ordrer = Array.from({ length: 1466 }, (_, i) => ordre({ id: `O${i}`, orderNumber: i, state: "CLOSED" }));
    const alle = await klient.hentAlle("Order", "orders", MinubaOrdre, { state: "closed" });
    expect(alle).toHaveLength(1466);
    expect(m.kald.map((k) => k.p.get("start"))).toEqual([null, "1000"]);
  });

  it("et ufuldstændigt svar er en fejl", async () => {
    const { m, klient } = opsaet();
    m.greb = () => svar({ success: "true", totalCount: 5, orders: [ordre({ id: "O1" })] });
    await expect(klient.hentAlle("Order", "orders", MinubaOrdre)).rejects.toThrow(/1 af 5 rækker/);
  });

  it("HTTP 200 med success false er en fejl med Minubas forklaring", async () => {
    const { m, klient } = opsaet();
    m.greb = () => svar(optaget.afvist);
    await expect(klient.hentAlle("Order", "orders", MinubaOrdre)).rejects.toThrow("afvist af Minuba (limit: Den maksimale sidestørrelse er 1000)");
    expect(m.kald).toHaveLength(1);
  });

  it("læsekald prøves igen ved fejl hos Minuba, skrivekald gør ikke", async () => {
    const { m, klient } = opsaet();
    m.greb = () => (m.kald.length < 3 ? svar({}, 503) : undefined);
    expect(await klient.hentAlle("Order", "orders", MinubaOrdre)).toEqual([]);
    m.kald = [];
    await expect(klient.opret("Order", { name: "x" })).rejects.toMatchObject({ uvist: true, status: 503 });
    expect(m.kald).toHaveLength(1);
  });

  it("skrivekald uden svar er uvist, afvist kald er ikke", async () => {
    const { m, klient } = opsaet();
    m.greb = () => {
      throw new TypeError("fetch failed");
    };
    await expect(klient.opret("Order", {})).rejects.toMatchObject({ uvist: true });
    m.greb = () => svar(optaget.afvist);
    await expect(klient.opret("Order", {})).rejects.toMatchObject({ uvist: false });
  });

  it("401 giver ét nyt forsøg med nyt token", async () => {
    const { m, login, klient } = opsaet();
    m.greb = () => (m.kald.length === 1 ? svar({}, 401) : undefined);
    await klient.opret("Address", {});
    expect(login.glem).toHaveBeenCalledWith("adgang");
    m.greb = () => svar({}, 401);
    await expect(klient.opret("Address", {})).rejects.toMatchObject({ status: 401 });
  });

  it("kan ikke godkende, fakturere eller sende andet end de tilladte kald", async () => {
    const { m, klient } = opsaet();
    for (const sti of ["Order/Approve", "Order/State", "Invoice", "ExpenseLine"]) {
      await expect(klient.opret(sti as SkriveSti, {})).rejects.toBeInstanceOf(MinubaFejl);
    }
    expect(m.kald).toEqual([]);
  });
});

describe("dubletkontrol", () => {
  it("sammenligner kun cifrene", () => {
    expect(sammeRekvNr("53692 JLH", "53692")).toBe(true);
    expect(sammeRekvNr("879700 / 879701", "879701")).toBe(true);
    expect(sammeRekvNr("R115260066", "R115260066")).toBe(true);
    expect(sammeRekvNr("1879700", "879700")).toBe(false);
    expect(sammeRekvNr("", "879700")).toBe(false);
    expect(sammeRekvNr(null, "879700")).toBe(false);
  });

  it("søger fra dagen før rekvisitionen", () => {
    expect(soegFra("2026-12-01", NU)).toBe("2026-11-30T00:00:00.000+01:00");
    expect(soegFra(null, NU)).toBe("2026-08-03T00:00:00.000+01:00");
  });

  it.each(["ORDER_DRAFT", "STARTED", "COMPLETED", "CLOSED", "REJECTED"])("finder en sag i tilstanden %s", async (state) => {
    const { m, klient } = opsaet();
    m.ordrer = [ordre({ id: "O1", state, clientId: FAB.minubaId.toUpperCase(), reqno: "879700" })];
    expect((await findDublet(klient, tenant, FAB, "879700", "2026-11-17", NU))?.id).toBe("O1");
  });

  it("samme nummer hos en anden kunde er ikke en dublet, undtagen i samme nummerserie", async () => {
    const { m, klient } = opsaet();
    m.ordrer = [ordre({ clientId: HEDELUND.minubaId, reqno: "140095" })];
    expect(await findDublet(klient, tenant, FAB, "140095", null, NU)).toBeNull();
    expect(await findDublet(klient, tenant, AB, "140095", null, NU)).not.toBeNull();
  });
});

describe("arbejdsadresse", () => {
  it.each([
    ["Testvej 10, 1.th", "Testvej 10 1. th."],
    ["Store Testestræde 5, 1. 1.", "St. Testestræde 5, 1. sal, dør 1"],
    ["Vestre Stationsvej 5", "Vester Stationsvej 5"],
    ["Testvej 12A, st. tv", "Testvej 12 a. st. tv."],
    ["Gl. Testvej 3", "Gammel Testvej 3."],
  ])("%s = %s", (a, b) => {
    expect(adresseNoegle(a, "5000")).not.toBeNull();
    expect(adresseNoegle(a, "5000")).toBe(adresseNoegle(b, "5000"));
  });

  it.each([
    ["Testvej 10", "Testvej 100"],
    ["Testvej 10, 1.th", "Testvej 10, 1.tv"],
    ["Testvej 10", "Testvej 10, 1.th"],
    ["Testvej 12", "Testvej 12B"],
  ])("%s er ikke %s", (a, b) => expect(adresseNoegle(a, "5000")).not.toBe(adresseNoegle(b, "5000")));

  it("flere numre på én linje kan ikke bruges til et match", () => {
    for (const l of ["Testvej 12-14", "Testvej 1 + 3", "Testvej 1 og 3", "Afdeling", ""]) expect(adresseNoegle(l, "5000")).toBeNull();
  });

  const u = {
    adresse: { gade: "Testvej", nr: "10", etage: "1.th", postnr: "5000", by: "Odense C" },
    lejer: "Anna Hansen",
    lejerTelefoner: ["20000001"],
  };
  const iMinuba = (a: Raekke) => ({ ...optaget.adresser.addresses[0], id: "A1", clientId: AB.minubaId, streetAddress: "Testvej 10 1.th", ...a });

  it("genbruger kundens adresse", async () => {
    const { m, klient } = opsaet();
    m.adresser = [iMinuba({})];
    expect(await findEllerOpretAdresse(klient, AB, u)).toEqual({ id: "A1", ny: false });
    expect(m.skrevet()).toEqual([]);
  });

  it.each([{ att: "Lejer: Den Forrige" }, { cellPhone: "99999999" }, { deleted: true }, { addressType: "CONTACT" }, { postCode: "5230" }])(
    "genbruger ikke en adresse med %o",
    async (afvigelse) => {
      const { m, klient } = opsaet();
      m.adresser = [iMinuba(afvigelse)];
      expect((await findEllerOpretAdresse(klient, AB, u)).ny).toBe(true);
      const p = m.skrevet("Address")[0]!.p as URLSearchParams;
      expect(Object.fromEntries(p)).toEqual({
        addressType: "DELIVERY",
        name: "ARBEJDERNES BOLIGFORENING",
        streetAddress: "Testvej 10, 1.th",
        postCode: "5000",
        city: "Odense C",
        country: "Danmark",
        att: "Lejer: Anna Hansen",
        cellPhone: "20000001",
      });
    },
  );
});

describe("opret sag", () => {
  it.each(["ab-140095", "fab-879700", "fab-883223", "sab-R115260066"])("%s bliver til en kladde med rekvisitionen vedhæftet", async (navn) => {
    const { m, klient } = opsaet();
    const s = sag(navn);
    const kunde = tenant.kunder.find((k) => k.noegle === s.udtraek.kundeNoegle)!;
    expect(await opretSag(klient, tenant, s, NU)).toMatchObject({ status: "oprettet", ordrenr: 25706 });
    const p = m.skrevet("Order")[0]!.p as URLSearchParams;
    expect(Object.fromEntries(p)).toMatchObject({
      clientId: kunde.minubaId,
      contactAddressId: kunde.kontaktAdresseId,
      reqno: s.udtraek.rekvNr,
      departmentId: tenant.afdelingId,
      responsibleId: DANIEL,
      userId: DANIEL,
    });
    expect(m.skrevet().map((k) => k.sti)).toEqual(["Address", "Order", "File"]);
  });

  it("beskrivelsen har alle telefonnumre og noter", async () => {
    const { m, klient } = opsaet();
    await opretSag(klient, tenant, sag("sab-R115260066"), NU);
    const p = m.skrevet("Order")[0]!.p;
    expect(p.get("name")).toBe("Hjortøvænge 98, 5700 Svendborg");
    expect(p.get("theirref")).toBe("Ulrik Siehr");
    expect(p.get("description")).toMatch(/^Stoppet toilet\n\nLejer: Carl Testen Pedersen\nLejers telefon: 30000004, 30000005, 30000006\n/);
    expect(p.get("description")).toContain("Bemærk: Ønsket leveringsdato: 2026-11-25");
  });

  it("samme rekvisition to gange giver én sag", async () => {
    const { m, klient } = opsaet();
    await opretSag(klient, tenant, sag("fab-879700"), NU);
    expect(await opretSag(klient, tenant, sag("fab-879700"), NU)).toMatchObject({ status: "dublet", ordrenr: 25706, tilstand: "ORDER_DRAFT" });
    expect(m.skrevet("Order")).toHaveLength(1);
    expect(m.skrevet("Address")).toHaveLength(1);
  });

  it("opretter intet, når dubletkontrollen ikke kan gennemføres", async () => {
    const { m, klient } = opsaet();
    m.greb = (metode, sti) => (metode === "GET" && sti === "Order" ? svar({}, 500) : undefined);
    await expect(opretSag(klient, tenant, sag("fab-879700"), NU)).rejects.toThrow(/HTTP 500/);
    expect(m.skrevet()).toEqual([]);
  });

  it("opretter intet, når kontrollerne ikke er bestået, eller kunden mangler kontaktadresse", async () => {
    const { m, klient } = opsaet();
    const s = sag("ab-140095");
    const uden = { ...tenant, kunder: tenant.kunder.map((k) => ({ ...k, kontaktAdresseId: undefined })) };
    await expect(opretSag(klient, tenant, { ...s, kontrol: { ...s.kontrol, sikker: false } }, NU)).rejects.toThrow(/ikke godkendt/);
    await expect(opretSag(klient, uden, s, NU)).rejects.toThrow(/kontaktadresse/);
    expect(m.kald).toEqual([]);
  });

  it("tør tilstand læser, men skriver ikke", async () => {
    const { m, log, klient } = opsaet("toer");
    expect(await opretSag(klient, tenant, sag("ab-140095"), NU)).toEqual({ status: "toer" });
    expect(m.kald.length).toBeGreaterThan(0);
    expect(m.skrevet()).toEqual([]);
    expect(log.map((l) => [l.sti, l.toer])).toEqual([["Address", true], ["Order", true], ["File", true]]);
  });

  it("testkunde-tilstand rører aldrig den rigtige kunde", async () => {
    const { m, klient } = opsaet("testkunde");
    await opretSag(klient, tenant, sag("fab-879700"), NU);
    const p = m.skrevet("Order")[0]!.p;
    expect(p.get("clientId")).toBe(tenant.testkunde.minubaId);
    expect(p.get("contactAddressId")).toBe(tenant.testkunde.kontaktAdresseId);
    expect(p.get("name")).toMatch(/^TEST /);
    expect(JSON.stringify(m.kald.map((k) => [...(k.p as URLSearchParams).values()]))).not.toContain(FAB.minubaId);
  });

  it("loggen har id'er og rekv.nr., men ingen lejerdata", async () => {
    const { log, klient } = opsaet();
    await opretSag(klient, tenant, sag("sab-R115260066"), NU);
    const tekst = JSON.stringify(log);
    expect(tekst).toContain("R115260066");
    for (const hemmeligt of ["Carl", "Pedersen", "30000004", "Hjortøvænge", "lejer@example.com", "%PDF"]) expect(tekst).not.toContain(hemmeligt);
  });

  it("en fejlet vedhæftning kan gøres færdig uden en ny sag", async () => {
    const { m, klient } = opsaet();
    const s = sag("ab-140095");
    m.greb = (metode, sti) => (metode === "POST" && sti === "File" ? svar({}, 500) : undefined);
    const fejl = await opretSag(klient, tenant, s, NU).catch((e) => e);
    expect(fejl).toBeInstanceOf(HalvfaerdigSag);
    m.greb = () => undefined;
    expect(await faerdiggoerSag(klient, tenant, s, fejl.ordreId)).toMatchObject({ status: "oprettet", ordreId: fejl.ordreId });
    expect(await faerdiggoerSag(klient, tenant, s, fejl.ordreId)).toMatchObject({ status: "oprettet" });
    expect(m.skrevet("Order")).toHaveLength(1);
    expect(m.filer).toHaveLength(1);
  });

  it("forkerte felter i Minuba giver en fejl med feltnavne, ikke værdier", async () => {
    const { m, klient } = opsaet();
    const normal = m.fetch;
    const k2 = new MinubaKlient({
      login: { accessToken: async () => "x", glem: () => {} },
      tilstand: "kladde",
      log: () => {},
      fetch: (async (u: string, i: RequestInit) => {
        const r = await normal(u, i);
        for (const o of m.ordrer) Object.assign(o, { state: "NEW", description: "", resources: [] });
        return r;
      }) as unknown as typeof fetch,
    });
    await expect(opretSag(k2, tenant, sag("ab-140095"), NU)).rejects.toThrow("Ordre 25706 har forkerte felter i Minuba: tilstand, beskrivelse, tildelt");
    expect(klient.tilstand).toBe("kladde");
    expect(m.skrevet("File")).toEqual([]);
  });
});

it("linket til en sag er som i Minubas web-app", () => {
  // Kladde 25707 på testkunden.
  expect(ordreLink("B3F7CBF0-E8E1-4D78-B7BF-0FC5148E5561")).toBe("https://app.minuba.dk/?op=orderdetails&glist=b3f7cbf0-e8e1-4d78-b7bf-0fc5148e5561");
});

describe("brugerens mail", () => {
  it("kundeopsætningen først, ellers Minuba", async () => {
    const { m, klient } = opsaet();
    m.brugere = [{ id: tenant.brugere.henrik!.minubaId.toLowerCase(), email: "henrik@example.com", deleted: false }];
    expect(await brugerMail(klient, tenant, "daniel")).toBe("daniel@hdjke.dk");
    expect(m.kald).toEqual([]);
    expect(await brugerMail(klient, tenant, "henrik")).toBe("henrik@example.com");
    m.brugere = [];
    await expect(brugerMail(klient, tenant, "henrik")).rejects.toThrow(/ingen mailadresse/);
  });
});
