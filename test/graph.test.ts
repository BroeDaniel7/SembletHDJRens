import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { kortOpgave, nySagMail, type NySag } from "../src/graph/besked.js";
import { GraphKlient, type GraphLog, type GraphTilstand } from "../src/graph/klient.js";
import { hentMails, markerBehandlet, type HentetMail, type HentValg } from "../src/graph/postkasse.js";
import { sendMail } from "../src/graph/send.js";
import { GraphLogin } from "../src/graph/token.js";
import { laesMedRegler } from "../src/mail/laes.js";
import { kontroller } from "../src/mail/kontrol.js";
import type { MailInput } from "../src/mail/types.js";
import { loadTenant } from "../src/tenant.js";

const tenant = loadTenant("config/tenants/hdj.json");
const POSTKASSE = "/users/spuling%40hdjke.dk";
const PDF = new TextEncoder().encode("%PDF-1.4");
type Raekke = Record<string, any>;

const svar = (data: unknown, status = 200, headers: Record<string, string> = {}) => new Response(JSON.stringify(data), { status, headers });

/** Efterligner de dele af Microsoft Graph, adapteren bruger. */
class FalskGraph {
  mapper: Raekke[] = [
    { id: "IND", displayName: "Inbox" },
    { id: "BEH", displayName: "Behandlet" },
  ];
  mails: Raekke[] = [];
  kald: { metode: string; sti: string; url: URL; body: any; headers: Record<string, string> }[] = [];
  greb: (metode: string, sti: string) => Response | undefined = () => undefined;
  sideStoerrelse = 1000;

  aendringer = () => this.kald.filter((k) => k.metode !== "GET");

  fetch = (async (input: string, init: RequestInit) => {
    const url = new URL(input);
    const sti = url.pathname.replace("/v1.0", "").replace(POSTKASSE, "");
    const metode = init.method!;
    const body = init.body ? JSON.parse(String(init.body)) : undefined;
    this.kald.push({ metode, sti, url, body, headers: init.headers as Record<string, string> });
    return this.greb(metode, sti) ?? this.rute(metode, sti, url, body);
  }) as unknown as typeof fetch;

  private liste(url: URL, alle: Raekke[]): Response {
    const fra = Number(url.searchParams.get("$skip") ?? 0);
    const naeste = new URL(url);
    naeste.searchParams.set("$skip", String(fra + this.sideStoerrelse));
    return svar({ value: alle.slice(fra, fra + this.sideStoerrelse), ...(fra + this.sideStoerrelse < alle.length ? { "@odata.nextLink": naeste.href } : {}) });
  }

  private rute(metode: string, sti: string, url: URL, body: any): Response {
    if (sti === "/me/sendMail") return new Response(null, { status: 202 });
    if (sti === "/mailFolders") return this.liste(url, this.mapper);
    if (sti === "/mailFolders/inbox") return svar({ id: "IND" });
    let m = /^\/mailFolders\/([^/]+)\/messages$/.exec(sti);
    if (m) return this.liste(url, this.mails.filter((x) => x.parentFolderId === (m![1] === "inbox" ? "IND" : m![1])));
    if (sti === "/messages") {
      const noegle = /^internetMessageId eq '(.*)'$/.exec(url.searchParams.get("$filter")!)![1]!.replace(/''/g, "'");
      return this.liste(url, this.mails.filter((x) => x.internetMessageId === noegle));
    }
    m = /^\/messages\/([^/]+)(.*)$/.exec(sti);
    const mail = this.mails.find((x) => x.id === decodeURIComponent(m?.[1] ?? ""));
    if (!m || !mail) return svar({ error: { code: "ErrorItemNotFound", message: "hemmeligt indhold" } }, 404);
    if (metode === "PATCH") return svar(Object.assign(mail, body));
    if (m[2] === "/move") {
      // Som i Exchange: mailen får et nyt id i den nye mappe.
      Object.assign(mail, { id: `${mail.id}-flyttet`, parentFolderId: body.destinationId });
      return svar(mail, 201);
    }
    if (m[2] === "/attachments") return this.liste(url, mail.bilag.map(({ indhold: _, ...v }: Raekke) => v));
    const bilag = mail.bilag.find((v: Raekke) => m![2] === `/attachments/${v.id}/$value`);
    return new Response(bilag.indhold);
  }
}

let nr = 0;
const bilag = (v: Raekke = {}): Raekke => ({
  "@odata.type": "#microsoft.graph.fileAttachment",
  id: `V${++nr}`,
  name: "rekvisition.pdf",
  contentType: "application/pdf",
  size: 50_000,
  isInline: false,
  indhold: PDF,
  ...v,
});
const mail = (m: Raekke = {}): Raekke => ({
  id: `M${++nr}`,
  internetMessageId: `<${nr}@example.com>`,
  subject: "Emne",
  from: { emailAddress: { name: "Navn", address: "x@abodense.dk" } },
  receivedDateTime: "2026-12-22T09:00:00Z",
  isRead: false,
  body: { contentType: "text", content: "Tekst" },
  parentFolderId: "IND",
  bilag: [],
  ...m,
});

function opsaet(tilstand: GraphTilstand = "skriv") {
  const m = new FalskGraph();
  const log: GraphLog[] = [];
  const pauser: number[] = [];
  const login = { accessToken: vi.fn(async () => "adgang"), glem: vi.fn() };
  const g = new GraphKlient({
    login,
    postkasse: "spuling@hdjke.dk",
    egneDomaener: tenant.egneDomaener,
    tilstand,
    log: (l) => log.push(l),
    fetch: m.fetch,
    pause: async (ms) => void pauser.push(ms),
  });
  return { m, g, log, login, pauser };
}
async function hent(g: GraphKlient, valg: HentValg = {}): Promise<HentetMail[]> {
  const ud = [];
  for await (const x of hentMails(g, { pdfTekst: async () => "tekst", ...valg })) ud.push(x);
  return ud;
}
const fixture = (navn: string): MailInput => JSON.parse(readFileSync(`fixtures/mail/${navn}.json`, "utf8"));

describe("login", () => {
  it("fornyer med de rigtige felter og gemmer det nye refresh-token", async () => {
    const lager = { hent: async () => "gammelt", gem: vi.fn(async () => {}) };
    const f = vi.fn(async (_url: string, _init: RequestInit) => svar({ access_token: "a", refresh_token: "nyt", expires_in: 3600 }));
    const login = new GraphLogin({ tenantId: "t", clientId: "c", clientSecret: "h", lager, fetch: f as unknown as typeof fetch });
    expect(await login.accessToken()).toBe("a");
    expect(f.mock.calls[0]![0]).toBe("https://login.microsoftonline.com/t/oauth2/v2.0/token");
    expect(Object.fromEntries(f.mock.calls[0]![1].body as URLSearchParams)).toEqual({
      client_id: "c",
      client_secret: "h",
      scope: "offline_access User.Read Mail.ReadWrite.Shared Mail.Send",
      grant_type: "refresh_token",
      refresh_token: "gammelt",
    });
    expect(lager.gem).toHaveBeenCalledWith("nyt");
  });

  it.each([
    [400, true],
    [503, false],
  ])("HTTP %i: skal Daniel logge ind igen? %s", async (status, kraeverLogin) => {
    const f = async () => svar({ error: "invalid_grant", error_description: "daniel@hdjke.dk" }, status);
    const login = new GraphLogin({ tenantId: "t", clientId: "c", clientSecret: "h", lager: { hent: async () => "x", gem: async () => {} }, fetch: f as unknown as typeof fetch });
    await expect(login.accessToken()).rejects.toMatchObject({ kraeverLogin, message: `Microsoft afviste login (HTTP ${status}, invalid_grant)` });
  });
});

describe("hent mails", () => {
  it("SAB-mail og AB-mail med PDF kan læses af reglerne", async () => {
    const { m, g } = opsaet();
    const sab = fixture("sab-R115260066");
    const ab = fixture("ab-140095");
    m.mails = [
      mail({ subject: sab.subject, from: { emailAddress: { address: "noreply@sab.dk" } }, body: { content: sab.body.replace(/\n/g, "\r\n") } }),
      mail({ subject: ab.subject, from: { emailAddress: { name: "Jan", address: "jh@abodense.dk" } }, bilag: [bilag()] }),
    ];
    const mails = await hent(g, { pdfTekst: async () => ab.attachments[0]!.text! });
    expect(mails.map((x) => x.input.from)).toEqual(["noreply@sab.dk", "Jan <jh@abodense.dk>"]);
    for (const x of mails) {
      const r = laesMedRegler(x.input, tenant);
      if (r.status !== "laest") throw new Error(r.aarsag);
      expect(kontroller(r.udtraek, x.input, tenant).fejl).toEqual([]);
    }
    expect(mails[1]!.filer).toEqual([{ navn: "rekvisition.pdf", contentType: "application/pdf", indhold: PDF }]);
    expect(m.aendringer()).toEqual([]);
  });

  it("henter alle sider, ældste først, som ren tekst", async () => {
    const { m, g } = opsaet();
    m.sideStoerrelse = 2;
    m.mails = Array.from({ length: 5 }, () => mail());
    expect(await hent(g, { siden: new Date("2026-12-20T00:00:00Z") })).toHaveLength(5);
    const k = m.kald[0]!;
    expect(k.headers.Prefer).toBe('outlook.body-content-type="text"');
    expect(k.url.searchParams.get("$orderby")).toBe("receivedDateTime asc");
    expect(k.url.searchParams.get("$filter")).toBe("receivedDateTime ge 2026-12-20T00:00:00.000Z");
  });

  it("behandlede mails springes over, før vedhæftningerne hentes", async () => {
    const { m, g } = opsaet();
    m.mails = [mail({ internetMessageId: "<gammel>", bilag: [bilag()] }), mail({ internetMessageId: "<ny>" })];
    expect((await hent(g, { springOver: (id) => id === "<gammel>" })).map((x) => x.internetMessageId)).toEqual(["<ny>"]);
    expect(m.kald.filter((k) => k.sti.endsWith("/attachments"))).toHaveLength(1);
  });

  it("vælger PDF'er og skærmbilleder og fortæller, hvad der er udeladt", async () => {
    const { m, g } = opsaet();
    m.mails = [
      mail({
        bilag: [
          bilag({ name: "uden-type.pdf", contentType: "application/octet-stream" }),
          bilag({ name: "logo.png", contentType: "image/png", isInline: true, size: 4_000 }),
          bilag({ name: "skaerm.png", contentType: "image/png", isInline: true, size: 90_000, indhold: new Uint8Array([137, 80]) }),
          bilag({ name: "ark.xlsx", contentType: "application/vnd.ms-excel", indhold: new Uint8Array([1]) }),
          bilag({ name: "videresendt mail", "@odata.type": "#microsoft.graph.itemAttachment" }),
        ],
      }),
    ];
    const [x] = await hent(g);
    expect(x!.filer.map((f) => [f.navn, f.contentType])).toEqual([
      ["uden-type.pdf", "application/pdf"],
      ["skaerm.png", "image/png"],
    ]);
    expect(x!.udeladt).toEqual(["ark.xlsx", "videresendt mail"]);
  });

  it("en ødelagt PDF stopper ikke de andre mails, men et manglende program gør", async () => {
    const { m, g } = opsaet();
    m.mails = [mail({ bilag: [bilag()] }), mail()];
    const mails = await hent(g, { pdfTekst: async () => Promise.reject(new Error("Syntax Error")) });
    expect(mails).toHaveLength(2);
    expect(mails[0]!.input.attachments[0]!.text).toBeUndefined();
    await expect(hent(g, { pdfTekst: async () => Promise.reject(Object.assign(new Error(), { code: "ENOENT" })) })).rejects.toThrow(/pdftotext er ikke installeret/);
  });
});

describe("kald", () => {
  it("venter, så længe Microsoft beder om, og prøver igen", async () => {
    const { m, g, pauser } = opsaet();
    m.greb = () => (m.kald.length === 1 ? svar({}, 429, { "retry-after": "7" }) : m.kald.length === 2 ? svar({}, 503) : undefined);
    expect(await hent(g)).toEqual([]);
    expect(pauser).toEqual([7000, 4000]);
  });

  it("401 giver ét nyt forsøg med nyt token", async () => {
    const { m, g, login } = opsaet();
    m.greb = () => svar({}, 401);
    await expect(hent(g)).rejects.toMatchObject({ status: 401 });
    expect(login.glem).toHaveBeenCalledTimes(1);
    expect(m.kald).toHaveLength(2);
  });

  it("fejl viser koden, men ikke Microsofts tekst", async () => {
    const { m, g } = opsaet();
    m.greb = () => svar({ error: { code: "ErrorAccessDenied", message: "hemmeligt indhold" } }, 403);
    await expect(hent(g)).rejects.toThrow(/HTTP 403 ErrorAccessDenied$/);
  });

  it("sender aldrig tokenet til en fremmed adresse", async () => {
    const { m, g } = opsaet();
    m.greb = () => svar({ value: [], "@odata.nextLink": "https://example.com/v1.0/x" });
    await expect(hent(g)).rejects.toThrow(/Uventet adresse/);
    expect(m.kald).toHaveLength(1);
  });
});

describe("markér behandlet", () => {
  it("markerer som læst og flytter til Behandlet i roden, og kan gentages", async () => {
    const { m, g, log } = opsaet();
    m.mails = [mail({ internetMessageId: "<o'hara@example.com>" })];
    await markerBehandlet(g, "<o'hara@example.com>");
    expect(m.mails[0]).toMatchObject({ isRead: true, parentFolderId: "BEH" });
    expect(log.map((l) => l.handling)).toEqual(["laest", "flyttet"]);
    await markerBehandlet(g, "<o'hara@example.com>");
    expect(m.aendringer()).toHaveLength(2);
  });

  it("fortsætter, når flytningen fejlede sidste gang", async () => {
    const { m, g, log } = opsaet();
    m.mails = [mail({ internetMessageId: "<a>" })];
    m.greb = (_, sti) => (sti.endsWith("/move") ? svar({}, 500) : undefined);
    await expect(markerBehandlet(g, "<a>")).rejects.toMatchObject({ uvist: true });
    expect(log.at(-1)).toMatchObject({ handling: "flyttet", fejl: expect.stringContaining("HTTP 500") });
    m.greb = () => undefined;
    await markerBehandlet(g, "<a>");
    expect(m.mails[0]!.parentFolderId).toBe("BEH");
  });

  it("stopper, hvis mappen eller mailen ikke findes", async () => {
    const { m, g } = opsaet();
    await expect(markerBehandlet(g, "<væk>")).rejects.toThrow(/hverken i indbakken eller i Behandlet/);
    m.mapper.pop();
    await expect(markerBehandlet(g, "<væk>")).rejects.toThrow(/Fandt 0 mapper/);
  });

  it("læsetilstand ændrer intet", async () => {
    const { m, g, log } = opsaet("laes");
    m.mails = [mail({ internetMessageId: "<a>" })];
    await markerBehandlet(g, "<a>");
    await sendMail(g, { til: ["daniel@hdjke.dk"], emne: "x", tekst: "y" });
    expect(m.aendringer()).toEqual([]);
    expect(log.map((l) => [l.handling, l.toer])).toEqual([["laest", true], ["flyttet", true], ["sendt", true]]);
  });
});

describe("send", () => {
  const basis = { emne: "Emne", tekst: "Tekst" };

  it("samme person får kun én mail", async () => {
    const { m, g, log } = opsaet();
    await sendMail(g, { ...basis, til: ["daniel@hdjke.dk", "Daniel@hdjke.dk"], cc: ["DANIEL@hdjke.dk", "jesper@hdjke.dk"], ordrenr: 25706 });
    const b = m.kald[0]!.body.message;
    expect(b.toRecipients).toEqual([{ emailAddress: { address: "daniel@hdjke.dk" } }]);
    expect(b.ccRecipients).toEqual([{ emailAddress: { address: "jesper@hdjke.dk" } }]);
    expect(log).toEqual([{ handling: "sendt", toer: false, modtagere: ["daniel@hdjke.dk", "jesper@hdjke.dk"], ordrenr: 25706, fejl: null }]);
  });

  it.each(["jcg@fabbo.dk", "x@ondhdjke.dk", "x@hdjke.dk.example.com", "a@fabbo.dk,b@hdjke.dk", "hdjke.dk"])("sender aldrig til %s", async (adresse) => {
    const { m, g } = opsaet();
    await expect(sendMail(g, { ...basis, til: ["daniel@hdjke.dk"], cc: [adresse] })).rejects.toThrow(/må ikke sendes/);
    await expect(sendMail(g, { ...basis, til: [] })).rejects.toThrow(/ingen modtager/);
    expect(m.kald).toEqual([]);
  });

  it("prøver ikke igen, når det er uvist, om mailen er sendt", async () => {
    const { m, g } = opsaet();
    m.greb = () => svar({}, 504);
    await expect(sendMail(g, { ...basis, til: ["daniel@hdjke.dk"] })).rejects.toMatchObject({ uvist: true });
    expect(m.kald).toHaveLength(1);
  });

  it("filer, der ikke er plads til, nævnes i mailen", async () => {
    const { m, g } = opsaet();
    const fil = (navn: string, bytes: number) => ({ navn, contentType: "application/pdf", indhold: new Uint8Array(bytes) });
    await sendMail(g, { ...basis, til: ["daniel@hdjke.dk"], filer: [fil("stor.pdf", 3_000_000), fil("lille.pdf", 3)] });
    const b = m.kald[0]!.body.message;
    expect(b.attachments).toEqual([{ "@odata.type": "#microsoft.graph.fileAttachment", name: "lille.pdf", contentType: "application/pdf", contentBytes: "AAAA" }]);
    expect(b.body.content).toBe("Tekst\n\nFor stor til at blive vedhæftet: stor.pdf");
  });
});

describe("besked om ny sag", () => {
  const sag = (navn: string): NySag => {
    const input = fixture(navn);
    const r = laesMedRegler(input, tenant);
    if (r.status !== "laest") throw new Error(r.aarsag);
    return {
      ordreId: "B3F7CBF0-E8E1-4D78-B7BF-0FC5148E5561",
      ordrenr: 25707,
      kundenavn: "Kunden",
      udtraek: r.udtraek,
      kontrol: kontroller(r.udtraek, input, tenant),
      filer: [],
      tildelt: ["daniel@hdjke.dk"],
      ansvarlig: "daniel@hdjke.dk",
    };
  };

  it("har emne, link, lejer og alle telefonnumre", () => {
    const b = nySagMail(sag("sab-R115260066"));
    expect(b.emne).toBe("Ny rensesag 25707: Hjortøvænge 98, 5700 Svendborg – Stoppet toilet");
    expect(b.tekst).toContain("https://app.minuba.dk/?op=orderdetails&glist=b3f7cbf0-e8e1-4d78-b7bf-0fc5148e5561");
    expect(b.tekst).toContain("Telefon: 30000004, 30000005, 30000006");
    expect(b.tekst).toContain("- Ønsket leveringsdato: 2026-11-25");
  });

  it("akutte sager og manglende oplysninger kan ses", () => {
    const s = sag("fab-879700");
    const b = nySagMail({ ...s, kontrol: { ...s.kontrol, akut: true } });
    expect(b.emne).toBe("AKUT: Ny rensesag 25707: Store Testestræde 5, 1. 1., 5610 Assens – køkkenvask stoppet");
    expect(b.tekst).toContain("Lejer: står ikke på rekvisitionen");
  });

  it("lange opgaver forkortes ved et ord", () => {
    expect(kortOpgave("Toilet løber over og der står vand på gulvet i hele badeværelset og gangen")).toBe("Toilet løber over og der står vand på gulvet i hele …");
    expect(kortOpgave(null)).toBe("");
  });
});
