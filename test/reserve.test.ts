import Anthropic from "@anthropic-ai/sdk";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { claudeFraMiljoe, ClaudeReserve, type ClaudeLog, type ReserveMail } from "../src/claude/reserve.js";
import { manuelMail } from "../src/graph/manuel.js";
import { afgoer } from "../src/mail/afgoer.js";
import { gemEksempel } from "../src/mail/eksempel.js";
import type { MailInput } from "../src/mail/types.js";
import { loadTenant } from "../src/tenant.js";

const tenant = loadTenant("config/tenants/hdj.json");
const fixture = (navn: string): MailInput => JSON.parse(readFileSync(`fixtures/mail/${navn}.json`, "utf8"));
const pdf = { navn: "rekvisition.pdf", contentType: "application/pdf", indhold: new TextEncoder().encode("%PDF-1.4") };
const billede = { navn: "opgaveinfo.png", contentType: "image/png", indhold: new Uint8Array([1, 2, 3]) };

const barfoed = (over: Partial<ReserveMail> = {}): ReserveMail => ({
  internetMessageId: "<b1@example.com>",
  input: {
    from: "Vicevært <vv@barfoedgroup.dk>",
    subject: "Stoppet afløb Testgade 4",
    body: "Rekvisition nr. 53692 JLH. Se billedet.",
    attachments: [{ filename: "opgaveinfo.png", contentType: "image/png" }],
  },
  filer: [billede],
  ...over,
});
const SVAR = {
  rekvNr: "53692",
  rekvDato: "2026-12-20",
  opgave: "Stoppet køkkenvask",
  adresse: { gade: "Testgade", nr: "4", etage: "1. tv", postnr: "5800", by: "Nyborg" },
  adresseRaa: "Testgade 4, 1. tv, 5800 Nyborg",
  lejer: "Test Lejer",
  lejerTelefoner: ["+45 20 00 00 03"],
  lejerMail: null,
  lejemaal: null,
  bestiltAf: null,
  bestillerMail: null,
  ean: null,
  fakturaTil: null,
  antalSager: 1,
  tvivl: [] as string[],
};

/** Den rigtige SDK mod et efterlignet Claude API, så også kaldets form og SDK'ens fejl prøves. */
function opsaet(svar: unknown = SVAR, { status = 200, stop = "end_turn" } = {}) {
  const log: ClaudeLog[] = [];
  const kald: any[] = [];
  const falsk = vi.fn(async (_url: unknown, init?: RequestInit) => {
    kald.push(JSON.parse(String(init!.body)));
    const body =
      status === 200
        ? {
            id: "msg_1", type: "message", role: "assistant", model: "claude-sonnet-5-5", stop_reason: stop, stop_sequence: null,
            content: [{ type: "text", text: typeof svar === "string" ? svar : JSON.stringify(svar), citations: null }],
            usage: { input_tokens: 2000, output_tokens: 300 },
          }
        : { type: "error", error: { type: "invalid_request_error", message: "hemmeligt indhold" } };
    return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  });
  const klient = new Anthropic({ apiKey: "test", fetch: falsk as unknown as typeof fetch, maxRetries: 0 });
  return { reserve: new ClaudeReserve({ klient, model: "claude-sonnet-5-5", log: (l) => log.push(l) }), log, kald };
}

describe("regler først", () => {
  it("spørger ikke Claude, når reglerne er sikre", async () => {
    const { reserve, kald } = opsaet();
    const a = await afgoer({ internetMessageId: "<1>", input: fixture("ab-140095"), filer: [pdf] }, tenant, reserve);
    expect(a.vej).toBe("regel");
    expect(kald).toHaveLength(0);
  });

  it("sender ikke mails fra ukendte afsendere til Claude", async () => {
    const { reserve, kald } = opsaet();
    const mail = barfoed();
    mail.input.from = "privat@example.com";
    const a = await afgoer(mail, tenant, reserve);
    expect(a).toMatchObject({ vej: "manuel", spurgtClaude: false, aarsager: [expect.stringContaining("ikke på kundelisten")] });
    expect(kald).toHaveLength(0);
  });

  it("spørger ikke Claude, når reglerne ser, at det ikke er en rensesag", async () => {
    const { reserve, kald } = opsaet();
    const input = fixture("ab-140095");
    input.attachments[0]!.text = input.attachments[0]!.text!.replace("Stoppet Kv", "Sprunget vandrør");
    const a = await afgoer({ internetMessageId: "<1>", input: { ...input, subject: "Rek. 140095" }, filer: [pdf] }, tenant, reserve);
    expect(a).toMatchObject({ vej: "ikke_rens", aarsager: ["Ikke en rensesag"] });
    expect(kald).toHaveLength(0);
  });

  it("lader ikke reglerne læse kun den ene af to PDF'er", async () => {
    const input = fixture("ab-140095");
    input.attachments.push({ ...input.attachments[0]!, filename: "nr2.pdf" });
    const a = await afgoer({ internetMessageId: "<1>", input, filer: [pdf, pdf] }, tenant, null);
    expect(a).toMatchObject({ vej: "manuel", aarsager: ["Mailen fra ARBEJDERNES BOLIGFORENING har 2 PDF'er"] });
  });
});

describe("Claude-reserven", () => {
  it("læser en mail uden faste regler, og svaret går gennem de samme kontroller", async () => {
    const { reserve, kald, log } = opsaet();
    const a = await afgoer(barfoed(), tenant, reserve);
    if (a.vej !== "claude") throw new Error(JSON.stringify(a));
    expect(a.udtraek).toMatchObject({ format: "CLAUDE", kundeNoegle: "barfoed", rekvNr: "53692", lejerTelefoner: ["20000003"] });
    expect(a.kontrol.noter[0]).toContain("Læst af Claude");
    expect(kald).toHaveLength(1);
    expect(kald[0]).toMatchObject({ model: "claude-sonnet-5-5", output_config: { format: { type: "json_schema" } } });
    expect(kald[0].tools).toBeUndefined();
    expect(kald[0].messages[0].content.map((b: any) => b.type)).toEqual(["image", "text"]);
    expect(log).toEqual([{ handling: "claude", internetMessageId: "<b1@example.com>", model: "claude-sonnet-5-5", inputTokens: 2000, outputTokens: 300, fejl: null }]);
  });

  it.each([
    ["forkert rekv.nr.", { rekvNr: "99999" }, "ligner ikke"],
    ["et nummer, der ikke står i mailen", { rekvNr: "53693" }, "eller i mailteksten"],
    ["en del af et længere nummer", { rekvNr: "15369" }, "eller i mailteksten"],
    ["manglende adresse", { adresse: null }, "Arbejdsadressen mangler"],
    ["ugyldigt postnummer", { adresse: { ...SVAR.adresse, postnr: "58" } }, "Arbejdsadressen mangler"],
    ["tvivl", { tvivl: ["Husnummeret er utydeligt"] }, "Husnummeret er utydeligt"],
    ["flere sager", { antalSager: 3 }, "Der er 3 sager i samme mail"],
  ])("sender til manuel behandling ved %s", async (_navn, over, aarsag) => {
    const a = await afgoer(barfoed(), tenant, opsaet({ ...SVAR, ...over }).reserve);
    expect(a).toMatchObject({ vej: "manuel", spurgtClaude: true });
    if (a.vej === "manuel") expect(a.aarsager.join("\n")).toContain(aarsag);
  });

  it("afviser en adresse og en telefon, der ikke står i teksten", async () => {
    const mail = barfoed({ filer: [] });
    mail.input.attachments = [];
    const a = await afgoer(mail, tenant, opsaet().reserve);
    expect(a).toMatchObject({ vej: "manuel", aarsager: [expect.stringContaining("arbejdsadresse"), expect.stringContaining("telefonnummer")] });
    mail.input.body += "\nTestgade 4, 1. tv\n5800 Nyborg\nTlf. 2000 0003";
    expect((await afgoer(mail, tenant, opsaet().reserve)).vej).toBe("claude");
  });

  it("dropper en ugyldig dato", async () => {
    const a = await afgoer(barfoed(), tenant, opsaet({ ...SVAR, rekvDato: "2026-02-31" }).reserve);
    expect(a.udtraek?.rekvDato).toBeNull();
  });

  it.each([
    ["nede", SVAR, { status: 529 }, "HTTP 529"],
    ["over loftet", SVAR, { status: 400 }, "HTTP 400"],
    ["afbrudt", SVAR, { stop: "refusal" }, "ikke et brugbart svar"],
    ["ødelagt JSON", '{"rekvNr": "5', {}, "ikke et brugbart svar"],
  ])("går til manuel behandling, når Claude er %s", async (_navn, svar, valg, aarsag) => {
    const { reserve, log } = opsaet(svar, valg);
    const a = await afgoer(barfoed(), tenant, reserve);
    expect(a).toMatchObject({ vej: "manuel", spurgtClaude: true, aarsager: [expect.stringContaining("ingen faste regler"), expect.stringContaining(aarsag)] });
    expect(log[0]!.fejl).toBeTruthy();
    expect(JSON.stringify([a, log])).not.toContain("hemmeligt");
  });

  it("sender ikke en filtype, Claude ikke kan læse", async () => {
    const { reserve, kald } = opsaet();
    const a = await afgoer(barfoed({ filer: [{ ...billede, contentType: "image/heic" }] }), tenant, reserve);
    expect(a.vej).toBe("manuel");
    expect(kald).toHaveLength(0);
  });

  it("er slået fra uden nøgle eller i kundeopsætningen", () => {
    expect(claudeFraMiljoe({}, tenant)).toBeNull();
    expect(claudeFraMiljoe({ ANTHROPIC_API_KEY: "x" }, { ...tenant, claudeReserve: false })).toBeNull();
    expect(claudeFraMiljoe({ ANTHROPIC_API_KEY: "x" }, tenant)).toBeInstanceOf(ClaudeReserve);
  });
});

describe("mail om manuel behandling", () => {
  const sag = (body: string, filer = [pdf]) => ({
    mail: { input: { from: "x@example.com", subject: "Hjælp", body, attachments: [] }, filer, udeladt: ["mail.eml"], modtaget: "2026-12-22T09:00:00Z" },
    afgoerelse: { vej: "manuel" as const, aarsager: ["Kan ikke se, hvem kunden er"], udtraek: null },
    til: "daniel@hdjke.dk",
  });

  it("har årsagen i klart sprog og rekvisitionen vedhæftet", () => {
    const m = manuelMail(sag("hemmelig tekst"), tenant);
    expect(m).toMatchObject({ til: ["daniel@hdjke.dk"], emne: "Manuel behandling: Hjælp", filer: [pdf] });
    expect(m.cc).toBeUndefined();
    expect(m.tekst).toContain("- Kan ikke se, hvem kunden er");
    expect(m.tekst).toContain("22.12.2026, 10.00");
    expect(m.tekst).toContain("mail.eml");
    expect(m.tekst).not.toContain("hemmelig tekst");
  });

  it("har mailens tekst med, når der ingen filer er, men aldrig kodeord", () => {
    const m = manuelMail(sag("Toilet stoppet\nPassword: abc123", []), tenant);
    expect(m.tekst).toContain("Toilet stoppet");
    expect(m.tekst).not.toContain("abc123");
  });

  it("siger, når det ikke er en rensesag", () => {
    const s = sag("");
    const m = manuelMail({ ...s, afgoerelse: { ...s.afgoerelse, vej: "ikke_rens" } }, tenant);
    expect(m.emne).toBe("Ikke en rensesag: Hjælp");
  });
});

it("gemmer eksemplet i mappen, også når filnavnet peger ud af den", async () => {
  const mappe = await mkdtemp(join(tmpdir(), "eks-"));
  try {
    const mail = barfoed({ filer: [{ ...billede, navn: "../../ond.png" }] });
    const a = await afgoer(mail, tenant, null);
    const sti = await gemEksempel(mappe, mail, a);
    expect((await readdir(sti)).sort()).toEqual(["1-.._.._ond.png", "mail.json", "resultat.json"]);
    expect(JSON.parse(await readFile(join(sti, "mail.json"), "utf8"))).toEqual(mail.input);
    expect(await readdir(mappe)).toHaveLength(1);
  } finally {
    await rm(mappe, { recursive: true });
  }
});
