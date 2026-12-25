import { existsSync, readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { claudeFraMiljoe, type ClaudeLog } from "../src/claude/reserve.js";
import { tolkSvar } from "../src/claude/svar.js";
import { kontroller } from "../src/mail/kontrol.js";
import { laesMedRegler } from "../src/mail/laes.js";
import type { MailInput } from "../src/mail/types.js";
import { loadTenant } from "../src/tenant.js";

// Rammer det rigtige Claude API, men kun med anonymiserede mails. Køres lokalt med: npm run test:claude
const koer = process.env.CLAUDE_INTEGRATION === "1";
if (koer && existsSync(".env")) process.loadEnvFile(".env");
const tenant = loadTenant("config/tenants/hdj.json");

it.skipIf(!koer).each(["ab-140095", "sab-R115260066"])("Claude læser %s som reglerne", { timeout: 150_000 }, async (navn) => {
  const mail: MailInput = JSON.parse(readFileSync(`fixtures/mail/${navn}.json`, "utf8"));
  const regler = laesMedRegler(mail, tenant);
  if (regler.status !== "laest") throw new Error(regler.aarsag);
  const log: ClaudeLog[] = [];
  const reserve = claudeFraMiljoe(process.env, tenant, (l) => log.push(l));
  if (!reserve) throw new Error("ANTHROPIC_API_KEY mangler i .env, eller reserven er slået fra");
  // PDF'ens tekst lægges i mailen, for de anonymiserede eksempler har ingen PDF.
  const input = { ...mail, body: [mail.body, ...mail.attachments.map((a) => a.text ?? "")].join("\n"), attachments: [] };
  const svar = await reserve.spoerg({ internetMessageId: `<test-${navn}>`, input, filer: [] });
  console.log(JSON.stringify(log));
  if (svar.status !== "svar") throw new Error(svar.aarsag);
  const { udtraek, tvivl } = tolkSvar(svar.svar, input, tenant);
  const { kundeNoegle, rekvNr, rekvDato, adresse, lejerTelefoner } = regler.udtraek;
  expect(tvivl).toEqual([]);
  expect(udtraek).toMatchObject({ kundeNoegle, rekvNr, rekvDato, lejerTelefoner, adresse: { gade: adresse!.gade, nr: adresse!.nr, postnr: adresse!.postnr } });
  expect(kontroller(udtraek, input, tenant, svar.svar.erRensesag).sikker).toBe(true);
});
