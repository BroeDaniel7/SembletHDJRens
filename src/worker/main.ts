import { existsSync } from "node:fs";
import { setTimeout as vent } from "node:timers/promises";
import { claudeFraMiljoe } from "../claude/reserve.js";
import { graphFraMiljoe, type GraphTilstand } from "../graph/index.js";
import { minubaFraMiljoe, type SkriveTilstand } from "../minuba/index.js";
import { loadTenant } from "../tenant.js";
import { meldLiv } from "./alarm.js";
import { aabnDb } from "./db.js";
import { koer } from "./koer.js";
import { Lager, type Tilstand } from "./lager.js";

// npm run worker                  kører hvert 15. minut
// npm run worker -- --een-gang    kører én gang
// npm run worker -- --maal        viser antal mails pr. vej
// npm run proev                   én kørsel i testtilstand med lokal database, uanset hvad der står i .env
if (existsSync(".env")) process.loadEnvFile(".env");
const env = process.env;

const TILSTANDE: Record<Tilstand, { minuba: SkriveTilstand; graph: GraphTilstand }> = {
  skygge: { minuba: "toer", graph: "laes" },
  test: { minuba: "test", graph: "skriv" },
  kladde: { minuba: "kladde", graph: "skriv" },
};
const proev = process.argv.includes("--test");
const mode = proev ? "test" : env.MODE?.trim() || "skygge";
if (!Object.hasOwn(TILSTANDE, mode)) throw new Error(`MODE skal være ${Object.keys(TILSTANDE).join(", ")}, ikke "${mode}"`);
const tilstand = mode as Tilstand;

const siden = env.START_FRA?.trim() ? new Date(env.START_FRA) : undefined;
if (siden && Number.isNaN(siden.getTime())) throw new Error("START_FRA skal være en dato, fx 2026-12-23");

const opsaetning = loadTenant(env.TENANT_CONFIG?.trim() || "config/tenants/hdj.json");
const ekstra = tilstand === "test" ? (env.TEST_AFSENDERE ?? "").toLowerCase().split(/[\s,;]+/).filter(Boolean) : [];
const tenant = { ...opsaetning, testAfsendere: [...opsaetning.testAfsendere, ...ekstra], videresendere: ekstra };
const graph = graphFraMiljoe(env, tenant, TILSTANDE[tilstand].graph);
const minuba = minubaFraMiljoe(env, proev ? "testkunde" : TILSTANDE[tilstand].minuba);
const reserve = claudeFraMiljoe(env, tenant);
const log = (linje: object) => console.log(JSON.stringify({ tid: new Date().toISOString(), tilstand, ...linje }));

async function medLager(goer: (lager: Lager) => Promise<void>): Promise<void> {
  const db = await aabnDb(proev ? undefined : env.DATABASE_URL?.trim() || undefined);
  try {
    await goer(new Lager(db, tilstand));
  } finally {
    await db.luk();
  }
}
const enKoersel = () =>
  medLager(async (lager) => {
    const ok = await koer({ tenant, lager, graph, minuba, reserve, siden, kunTestAfsendere: proev, eksempelMappe: env.EKSEMPEL_MAPPE?.trim() || undefined, log });
    log({ handling: "koersel_slut" });
    if (ok && !proev) await meldLiv(env.ALARM_URL, log);
  });

if (process.argv.includes("--maal")) await medLager(async (lager) => console.table(await lager.maal()));
else if (process.argv.includes("--een-gang")) await enKoersel();
else {
  const stop = new AbortController();
  for (const signal of ["SIGINT", "SIGTERM"] as const) process.once(signal, () => stop.abort());
  while (!stop.signal.aborted) {
    const start = Date.now();
    // En fejl er logget og meldt. Næste kørsel prøver igen.
    await enKoersel().catch((e: unknown) => log({ handling: "koersel_fejlede", fejl: e instanceof Error ? e.message : String(e) }));
    await vent(Math.max(0, 15 * 60_000 - (Date.now() - start)), undefined, { signal: stop.signal }).catch(() => {});
  }
}
