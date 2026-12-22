import { existsSync } from "node:fs";
import { expect, it } from "vitest";
import { graphFraMiljoe, hentMails, markerBehandlet, sendMail, type GraphLog } from "../src/graph/index.js";
import { kontroller } from "../src/mail/kontrol.js";
import { laesMedRegler } from "../src/mail/laes.js";
import type { MailInput } from "../src/mail/types.js";
import { loadTenant } from "../src/tenant.js";

// Rammer den rigtige postkasse. Køres lokalt:
//   npm run test:graph       læser indbakken og Behandlet, ændrer intet
//   npm run test:graph:send  sender desuden én testmail til daniel@hdjke.dk
const koer = process.env.GRAPH_INTEGRATION;
if (koer && existsSync(".env")) process.loadEnvFile(".env");
const tenant = loadTenant("config/tenants/hdj.json");

/** Resultatet uden persondata. En mail, som Daniel har videresendt fra en privat konto, læses også, som om den var videresendt fra HDJ. */
function resultat(mail: MailInput): string {
  let r = laesMedRegler(mail, tenant);
  let laest = mail;
  let note = "";
  if (r.status === "ingen_regel" && !mail.from.includes(`@${tenant.egneDomaener[0]}`)) {
    laest = { ...mail, from: `test@${tenant.egneDomaener[0]}` };
    r = laesMedRegler(laest, tenant);
    note = " (læst som videresendt)";
  }
  if (r.status === "ingen_regel") return `ingen regel${note}: ${r.aarsag.replace(/[^\s(]+@/g, "…@")}`;
  const k = kontroller(r.udtraek, laest, tenant);
  return `format ${r.udtraek.format}, rekv.nr. ${r.udtraek.rekvNr}, ${k.sikker ? "sikker" : `${k.fejl.length} fejl i kontrollen`}${note}`;
}

it.skipIf(!koer)("læser postkassen uden at ændre noget", { timeout: 120_000 }, async () => {
  const log: GraphLog[] = [];
  const g = graphFraMiljoe(process.env, tenant, "laes", (l) => log.push(l));
  const linjer: string[] = [];
  const antal = { Indbakke: 0, Behandlet: 0 };
  for (const [navn, mappe] of [["Indbakke", undefined], ["Behandlet", "Behandlet"]] as const) {
    for await (const m of hentMails(g, { mappe })) {
      antal[navn]++;
      linjer.push(`${navn}: ${m.filer.length} filer, ${resultat(m.input)}`);
      // Slår mailen op på internetMessageId. I læsetilstand logges det kun.
      await markerBehandlet(g, m.internetMessageId);
    }
  }
  console.log(`${antal.Indbakke} mails i indbakken, ${antal.Behandlet} i Behandlet\n${linjer.join("\n")}`);
  expect(log.every((l) => l.toer)).toBe(true);
});

it.skipIf(koer !== "send")("sender en testmail til Daniel", { timeout: 60_000 }, async () => {
  const g = graphFraMiljoe(process.env, tenant, "skriv", () => {});
  await sendMail(g, {
    til: ["daniel@hdjke.dk"],
    emne: "TEST: Ny rensesag – æøå",
    tekst: "Testmail fra Semblet, modul 1. Kan slettes.",
    filer: [{ navn: "test-rekvisition æøå.pdf", contentType: "application/pdf", indhold: new TextEncoder().encode("%PDF-1.4\n%%EOF\n") }],
  });
});
