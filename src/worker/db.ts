import { mkdirSync } from "node:fs";

export interface Db {
  query<T = Record<string, unknown>>(sql: string, parametre?: unknown[]): Promise<T[]>;
  luk(): Promise<void>;
}

/** Ingen lejerdata, med én undtagelse: claude_svar, som slettes, når mailen er færdig, og senest efter 30 dage. */
const SKEMA = `
create table if not exists mails (
  tilstand text not null,
  internet_message_id text not null,
  modtaget timestamptz not null,
  status text not null default 'i_gang' check (status in ('i_gang', 'venter_claude', 'venter_kunde', 'faerdig')),
  vej text,
  kunde text,
  rekv_nr text,
  aarsag text,
  claude_ref text unique,
  claude_svar jsonb,
  opretter_siden timestamptz,
  ordre_id text,
  ordrenr integer,
  forsoeg integer not null default 0,
  sidste_fejl text,
  oprettet timestamptz not null default now(),
  opdateret timestamptz not null default now(),
  primary key (tilstand, internet_message_id)
);
create table if not exists beskeder (
  tilstand text not null,
  noegle text not null,
  slags text not null,
  status text not null check (status in ('sender', 'sendt', 'uvist')),
  tid timestamptz not null default now(),
  primary key (tilstand, noegle, slags)
);
create table if not exists driftsfejl (
  noegle text primary key,
  meldt timestamptz not null default now()
);`;

/** Postgres på serveren. Uden adresse bruges en lokal database i en mappe (PGlite), så appen kan prøves på en pc uden Postgres. */
export async function aabnDb(url: string | undefined, mappe = ".data/modul1"): Promise<Db> {
  let db: Db;
  if (url) {
    const { default: pg } = await import("pg");
    const klient = new pg.Client({ connectionString: url, connectionTimeoutMillis: 15_000, query_timeout: 30_000 });
    // Uden en lytter stopper en afbrudt forbindelse hele programmet. Det næste kald fejler alligevel.
    klient.on("error", () => {});
    await klient.connect();
    db = { query: async (sql, p = []) => (await klient.query(sql, p)).rows, luk: () => klient.end() };
  } else {
    const { PGlite } = await import("@electric-sql/pglite");
    if (!mappe.startsWith("memory://")) mkdirSync(mappe, { recursive: true, mode: 0o700 });
    const lokal = await PGlite.create(mappe);
    db = { query: async <T>(sql: string, p: unknown[] = []) => (await lokal.query<T>(sql, p)).rows, luk: () => lokal.close() };
  }
  try {
    // Kun én kørsel ad gangen. Låsen slippes, når forbindelsen lukkes.
    const [laas] = await db.query<{ ok: boolean }>("select pg_try_advisory_lock(487001) as ok");
    if (!laas?.ok) throw new Error("En anden kørsel er i gang");
    for (const s of SKEMA.split(";")) if (s.trim()) await db.query(s);
    return db;
  } catch (e) {
    await db.luk();
    throw e;
  }
}
