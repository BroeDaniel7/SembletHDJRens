import { existsSync, readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { loadTenant } from "../src/tenant.js";
import { laesMedRegler } from "../src/mail/laes.js";
import { kontroller } from "../src/mail/kontrol.js";
import { billedMaal, ocrTekst, pdfTekst } from "../src/mail/pdf.js";

// Hver test kører kun, hvor dens rigtige rekvisition ligger (fixtures/private, aldrig i git). Springes over i GitHub Actions.
const dir = "fixtures/private";
const tenant = loadTenant("config/tenants/hdj.json");
const cases = [
  { pdf: "ab-140095.pdf", from: "jh@abodense.dk", subject: "Rek. 140095 fra ARBEJDERNES BOLIGFORENING", rekv: "140095", postnr: "5000" },
  { pdf: "fab-879700.pdf", from: "jcg@fabbo.dk", subject: "RekvNr. 879700, køkkenvask stoppet", rekv: "879700", postnr: "5610" },
  { pdf: "fab-883223.pdf", from: "jcg@fabbo.dk", subject: "RekvNr. 883223, toilet trækker ikke ordentlingt", rekv: "883223", postnr: "5400" },
];

describe("rigtige PDF'er (lokalt)", () => {
  for (const c of cases) {
    it.skipIf(!existsSync(`${dir}/${c.pdf}`))(c.pdf, async () => {
      const text = await pdfTekst(readFileSync(`${dir}/${c.pdf}`));
      const mail = { from: c.from, subject: c.subject, body: "", attachments: [{ filename: c.pdf, contentType: "application/pdf", text }] };
      const r = laesMedRegler(mail, tenant);
      if (r.status !== "laest") throw new Error(r.aarsag);
      expect(r.udtraek.rekvNr).toBe(c.rekv);
      expect(r.udtraek.adresse?.postnr).toBe(c.postnr);
      expect(kontroller(r.udtraek, mail, tenant).sikker).toBe(true);
    });
  }
});

// Billederne fra mailen med rekvisition 51839. Kræver Tesseract med dan fra tessdata_best. Facit: ordre 25106.
const billeder = `${dir}/barfoed-billeder`;
if (existsSync(".env")) process.loadEnvFile(".env");
it.skipIf(!existsSync(billeder))("Barfoeds skærmbilleder (lokalt)", { timeout: 60_000 }, async () => {
  const attachments = [];
  for (const filename of readdirSync(billeder)) {
    const bytes = readFileSync(`${billeder}/${filename}`);
    const maal = billedMaal(bytes);
    if (!maal || Math.min(maal.bredde, maal.hoejde) < 250) continue;
    const { tekst, kontrol } = await ocrTekst(bytes);
    attachments.push({ filename, contentType: "image/jpeg", text: tekst, kontrolTekst: kontrol });
  }
  const mail = { from: "x@barfoedgroup.dk", subject: "Delvis stoppet faldstamme.", body: "Rekvisition nr. 51839", attachments };
  const r = laesMedRegler(mail, tenant);
  if (r.status !== "laest") throw new Error(r.aarsag);
  expect(r.udtraek.adresse).toMatchObject({ nr: "51", postnr: "5000" });
  expect(r.udtraek.lejerTelefoner).toHaveLength(1);
  expect(kontroller(r.udtraek, mail, tenant).sikker).toBe(true);
});
