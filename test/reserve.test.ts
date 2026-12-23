import Anthropic from "@anthropic-ai/sdk";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { claudeFraMiljoe, ClaudeReserve, type ClaudeLog, type ReserveMail } from "../src/claude/reserve.js";
import { manuelMail } from "../src/graph/manuel.js";
import { ClaudeSvar } from "../src/claude/svar.js";
import { indsaetMail, laesIndsatSvar, svarRef } from "../src/claude/mellemled.js";
import { afgoer as afgoerMail } from "../src/mail/afgoer.js";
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
  kundeNavn: "Barfoed Group",
  erRensesag: true as boolean | null,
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

/** Som i dispatcheren: Claude spørges kun, når reglerne ikke er sikre. */
async function afgoer(mail: ReserveMail, reserve: ClaudeReserve | null) {
  const a = afgoerMail(mail.input, tenant, null);
  if (a.vej !== "spoerg_claude" || !reserve) return a;
  const s = await reserve.spoerg(mail);
  return s.status === "svar" ? afgoerMail(mail.input, tenant, s.svar) : { ...a, aarsager: [...a.aarsager, s.aarsag] };
}

describe("regler først", () => {
  it("spørger ikke Claude, når reglerne er sikre", async () => {
    const { reserve, kald } = opsaet();
    const a = await afgoer({ internetMessageId: "<1>", input: fixture("ab-140095"), filer: [pdf] }, reserve);
    expect(a.vej).toBe("regel");
    expect(kald).toHaveLength(0);
  });

  it("spørger ikke Claude, når reglerne ser, at det ikke er en rensesag", async () => {
    const { reserve, kald } = opsaet();
    const input = fixture("ab-140095");
    input.attachments[0]!.text = input.attachments[0]!.text!.replace("Stoppet Kv", "Sprunget vandrør");
    const a = await afgoer({ internetMessageId: "<1>", input: { ...input, subject: "Rek. 140095" }, filer: [pdf] }, reserve);
    expect(a).toMatchObject({ vej: "ikke_rens", aarsager: ["Ikke en rensesag"] });
    expect(kald).toHaveLength(0);
  });

  it("lader ikke reglerne læse kun den ene af to PDF'er", async () => {
    const input = fixture("ab-140095");
    input.attachments.push({ ...input.attachments[0]!, filename: "nr2.pdf" });
    const a = await afgoer({ internetMessageId: "<1>", input, filer: [pdf, pdf] }, null);
    expect(a).toMatchObject({ vej: "spoerg_claude", aarsager: ["Mailen har 2 PDF'er"] });
  });
});

describe("Claude-reserven", () => {
  it("læser en mail uden faste regler, og svaret går gennem de samme kontroller", async () => {
    const { reserve, kald, log } = opsaet();
    const a = await afgoer(barfoed(), reserve);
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
    ["et nummer, der ikke står i mailen", { rekvNr: "53693" }, "kan ikke genfindes"],
    ["en del af et længere nummer", { rekvNr: "15369" }, "kan ikke genfindes"],
    ["manglende adresse", { adresse: null }, "Arbejdsadressen mangler"],
    ["ugyldigt postnummer", { adresse: { ...SVAR.adresse, postnr: "58" } }, "Arbejdsadressen mangler"],
    ["tvivl", { tvivl: ["Husnummeret er utydeligt"] }, "Husnummeret er utydeligt"],
    ["flere sager", { antalSager: 3 }, "Der er 3 sager i samme mail"],
  ])("sender til manuel behandling ved %s", async (_navn, over, aarsag) => {
    const a = await afgoer(barfoed(), opsaet({ ...SVAR, ...over }).reserve);
    expect(a).toMatchObject({ vej: "manuel" });
    if (a.vej === "manuel") expect(a.aarsager.join("\n")).toContain(aarsag);
  });

  it("afviser en adresse og en telefon, der ikke står i teksten", async () => {
    const mail = barfoed({ filer: [] });
    mail.input.attachments = [];
    const a = await afgoer(mail, opsaet().reserve);
    expect(a).toMatchObject({ vej: "manuel", aarsager: [expect.stringContaining("arbejdsadresse"), expect.stringContaining("telefonnummer")] });
    mail.input.body += "\nTestgade 4, 1. tv\n5800 Nyborg\nTlf. 2000 0003";
    expect((await afgoer(mail, opsaet().reserve)).vej).toBe("claude");
  });

  it("dropper en ugyldig dato", async () => {
    const a = await afgoer(barfoed(), opsaet({ ...SVAR, rekvDato: "2026-02-31" }).reserve);
    expect(a.udtraek).toMatchObject({ rekvDato: null });
  });

  it.each([
    ["nede", SVAR, { status: 529 }, "HTTP 529"],
    ["over loftet", SVAR, { status: 400 }, "HTTP 400"],
    ["afbrudt", SVAR, { stop: "refusal" }, "ikke et brugbart svar"],
    ["ødelagt JSON", '{"rekvNr": "5', {}, "ikke et brugbart svar"],
  ])("går til manuel behandling, når Claude er %s", async (_navn, svar, valg, aarsag) => {
    const { reserve, log } = opsaet(svar, valg);
    const a = await afgoer(barfoed(), reserve);
    expect(a).toMatchObject({ vej: "spoerg_claude", aarsager: [expect.stringContaining("ligner ikke de rekvisitioner"), expect.stringContaining(aarsag)] });
    expect(log[0]!.fejl).toBeTruthy();
    expect(JSON.stringify([a, log])).not.toContain("hemmeligt");
  });

  it("sender ikke en filtype, Claude ikke kan læse", async () => {
    const { reserve, kald } = opsaet();
    const a = await afgoer(barfoed({ filer: [{ ...billede, contentType: "image/heic" }] }), reserve);
    expect(a).toMatchObject({ aarsager: [expect.anything(), "Claude kan ikke læse filtypen image/heic"] });
    expect(kald).toHaveLength(0);
  });

  it("er enig med søgeordene, eller et menneske afgør det", () => {
    const input = barfoed().input;
    input.subject = "Testgade 4";
    const vej = (opgave: string, erRensesag: boolean | null) => afgoerMail(input, tenant, { ...SVAR, opgave, erRensesag }).vej;
    expect(vej("Vandet står i kælderen", true)).toBe("claude");
    expect(vej("Vandet står i kælderen", null)).toBe("manuel");
    expect(vej("Vandet står i kælderen", false)).toBe("ikke_rens");
    expect(vej("Stoppet toilet", false)).toBe("manuel");
    expect(vej("Sprunget vandrør", true)).toBe("manuel");
  });

  it("er slået fra uden nøgle eller i kundeopsætningen", () => {
    expect(claudeFraMiljoe({}, tenant)).toBeNull();
    expect(claudeFraMiljoe({ ANTHROPIC_API_KEY: "x" }, { ...tenant, claudeReserve: false })).toBeNull();
    expect(claudeFraMiljoe({ ANTHROPIC_API_KEY: "x" }, tenant)).toBeInstanceOf(ClaudeReserve);
  });
});

describe("Claude og kunden", () => {
  const input = (over: Partial<MailInput>): MailInput => ({ from: "x@gmail.com", subject: "Stoppet afløb", body: "Testgade 4, 1. tv, 5800 Nyborg. Tlf. 20000003. Rekv. 53692", attachments: [], ...over });
  const kunde = (over: Partial<MailInput>, kundeNavn: string | null) => afgoerMail(input(over), tenant, { ...SVAR, kundeNavn }).udtraek?.kundeNoegle;

  it("en kendt afsender bestemmer ikke kunden, når rekvisitionen har et andet navn", () => {
    expect(kunde({ from: "vv@barfoedgroup.dk" }, "Ny Boligforening")).toBeNull();
    expect(kunde({ from: "vv@barfoedgroup.dk" }, "Barfoed Group")).toBe("barfoed");
    expect(kunde({ from: "vv@barfoedgroup.dk" }, null)).toBe("barfoed");
  });

  it("filen vinder over mailteksten", () => {
    const fil = { filename: "r.pdf", contentType: "application/pdf", text: "Rekvisition fra Barfoed Group" };
    expect(kunde({ body: "Hilsen Per, per@fabbo.dk", attachments: [fil] }, "Per")).toBe("barfoed");
  });
});

describe("ukendt afsender", () => {
  const ukendt = (over: Partial<MailInput> = {}): MailInput => ({ from: "Kontor <kontor@nyboligforening.dk>", subject: "Stoppet afløb", body: "Testgade 4, 5800 Nyborg. Tlf. 20000003", attachments: [], ...over });
  const svar = { ...SVAR, rekvNr: null, kundeNavn: "Ny Boligforening" };

  it("spørger Claude og beder om at få kunden godkendt", () => {
    expect(afgoerMail(ukendt(), tenant, null).vej).toBe("spoerg_claude");
    const a = afgoerMail(ukendt(), tenant, svar);
    expect(a).toMatchObject({ vej: "ny_kunde", kundeNavn: "Ny Boligforening", udtraek: { kundeNoegle: null, adresse: { gade: "Testgade" } } });
    if (a.vej !== "ny_kunde") return;
    const m = manuelMail({ mail: { input: ukendt(), filer: [], udeladt: [], modtaget: "2026-12-22T09:00:00Z" }, afgoerelse: a, til: ["daniel@hdjke.dk"] }, tenant);
    expect(m.emne).toBe("Ny kunde skal godkendes: Stoppet afløb");
    expect(m.tekst).toContain("Kunde ifølge rekvisitionen: Ny Boligforening");
    expect(m.tekst).not.toContain("Det kan være");
  });

  it("peger på en kendt kunde med en ny afsender", () => {
    const a = afgoerMail(ukendt(), tenant, { ...svar, kundeNavn: "Sydfyns Almene Boliger" });
    if (a.vej !== "ny_kunde") throw new Error(a.vej);
    const m = manuelMail({ mail: { input: ukendt(), filer: [], udeladt: [], modtaget: "2026-12-22T09:00:00Z" }, afgoerelse: a, til: ["daniel@hdjke.dk"] }, tenant);
    expect(m.tekst).toContain("Det kan være Sydfyns Almene Boliger");
  });

  it("opretter sagen, når kunden er kommet på listen", () => {
    const ny = { ...tenant.kunder[0]!, noegle: "ny", navn: "Ny Boligforening", afsendere: ["@nyboligforening.dk"], format: null, rekvMoenster: "^\\d{4}$" };
    const a = afgoerMail(ukendt({ subject: "Rekv. 4711 stoppet afløb" }), { ...tenant, kunder: [...tenant.kunder, ny] }, { ...svar, rekvNr: "4711" });
    expect(a).toMatchObject({ vej: "claude", udtraek: { kundeNoegle: "ny" } });
  });

  it.each([
    ["reklame", { antalSager: 0, erRensesag: false }, "ikke_rens"],
    ["andet arbejde", { opgave: "Nye fliser på terrassen", erRensesag: false }, "ikke_rens"],
    ["manglende adresse", { adresse: null }, "manuel"],
    ["et rekv.nr., der ikke står i mailen", { rekvNr: "4711" }, "manuel"],
    ["tvivl", { tvivl: ["Husnummeret er utydeligt"] }, "manuel"],
  ])("%s", (navn, over, vej) => {
    const input = navn === "andet arbejde" ? ukendt({ subject: "Opgave" }) : ukendt();
    expect(afgoerMail(input, tenant, { ...svar, ...over }).vej).toBe(vej);
  });
});

describe("indsæt i Claude", () => {
  const json = JSON.stringify(SVAR, null, 2);

  it("mailen har instruks, skema, mailens tekst og filerne, og svaret går til den fælles postkasse", () => {
    const m = indsaetMail(barfoed(), "0123abcd", "daniel@hdjke.dk", "spuling@hdjke.dk");
    expect(m).toMatchObject({ til: ["daniel@hdjke.dk"], svarTil: "spuling@hdjke.dk", filer: [billede] });
    for (const felt of Object.keys(ClaudeSvar.shape)) expect(m.tekst).toContain(`"${felt}":`);
    expect(m.tekst).toContain("Rekvisition nr. 53692 JLH");
    expect(svarRef(`SV: TEST: ${m.emne}`)).toBe("0123abcd");
    expect(svarRef("Rek. 140095")).toBeNull();
    // Spørgsmålet, som står citeret under svaret, må aldrig selv kunne læses som et svar.
    expect(laesIndsatSvar(m.tekst)).toBeNull();
  });

  it.each([
    ["rent", json],
    ["kodeblok og citat", `Her er det:\n\`\`\`json\n${json}\n\`\`\`\n\nFra: Daniel\n> {"rekvNr": tekst eller null}`],
    ["delte linjer", json.replace("Stoppet køkkenvask", "Stoppet\r\nkøkkenvask")],
    ["krøllede anførselstegn", json.replace(/"([^"]*)"/g, "“$1”")],
  ])("læser svaret: %s", (_navn, tekst) => {
    expect(laesIndsatSvar(tekst)).toEqual(SVAR);
  });

  it("afviser et svar, der mangler felter eller er skåret over", () => {
    expect(laesIndsatSvar('{"rekvNr": "53692"}')).toBeNull();
    expect(laesIndsatSvar(json.slice(0, -5))).toBeNull();
  });
});

describe("mail om manuel behandling", () => {
  const sag = (body: string, filer = [pdf]) => ({
    mail: { input: { from: "x@example.com", subject: "Hjælp", body, attachments: [] }, filer, udeladt: ["mail.eml"], modtaget: "2026-12-22T09:00:00Z" },
    afgoerelse: { vej: "manuel" as const, aarsager: ["Kan ikke se, hvem kunden er"], udtraek: null },
    til: ["daniel@hdjke.dk"],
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
    const a = afgoerMail(mail.input, tenant, { ...SVAR, tvivl: ["x"] });
    if (a.vej === "spoerg_claude") throw new Error(a.vej);
    const sti = await gemEksempel(mappe, mail, a);
    expect((await readdir(sti)).sort()).toEqual(["1-.._.._ond.png", "mail.json", "resultat.json"]);
    expect(JSON.parse(await readFile(join(sti, "mail.json"), "utf8"))).toEqual(mail.input);
    expect(await readdir(mappe)).toHaveLength(1);
  } finally {
    await rm(mappe, { recursive: true });
  }
});
