import { existsSync, readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { kontroller } from "../src/mail/kontrol.js";
import { laesMedRegler } from "../src/mail/laes.js";
import type { MailInput } from "../src/mail/types.js";
import { minubaFraMiljoe, opretSag, type SkriveLog } from "../src/minuba/index.js";
import { loadTenant } from "../src/tenant.js";

// Rammer det rigtige Minuba, men kun testkunde 487. Køres lokalt med: npm run test:minuba
// Opretter én kladde pr. kørsel. Afvis den i Minuba bagefter.
const koer = process.env.MINUBA_INTEGRATION === "1";
if (koer && existsSync(".env")) process.loadEnvFile(".env");

it.skipIf(!koer)("opretter en kladde på testkunden og genkender den som dublet", { timeout: 120_000 }, async () => {
  const tenant = loadTenant("config/tenants/hdj.json");
  const mail: MailInput = JSON.parse(readFileSync("fixtures/mail/ab-140095.json", "utf8"));
  const r = laesMedRegler(mail, tenant);
  if (r.status !== "laest") throw new Error(r.aarsag);
  const kontrol = kontroller(r.udtraek, mail, tenant);
  const idag = new Date().toISOString().slice(0, 10);
  const input = {
    udtraek: { ...r.udtraek, rekvNr: `9${Date.now()}`, rekvDato: idag },
    kontrol,
    filer: [{ navn: "test-rekvisition æøå.pdf", contentType: "application/pdf", indhold: new TextEncoder().encode("%PDF-1.4\n%%EOF\n") }],
  };
  const log: SkriveLog[] = [];
  const klient = minubaFraMiljoe(process.env, "testkunde", (l) => log.push(l));
  const sag = await opretSag(klient, tenant, input);
  expect(sag.status).toBe("oprettet");
  if (sag.status === "oprettet") console.log(`Kladde ${sag.ordrenr} er oprettet på testkunden. Afvis den i Minuba.`);
  expect(log.find((l) => l.sti === "Order")?.felter.clientId).toBe(tenant.testkunde.minubaId);
  expect(await opretSag(klient, tenant, input)).toMatchObject({ status: "dublet", tilstand: "ORDER_DRAFT" });
});
