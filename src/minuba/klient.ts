import { z } from "zod";
import type { MinubaLogin } from "./token.js";

export const MINUBA_API = "https://app.minuba.dk/api/1";
/** Minubas største sidestørrelse. Et højere tal giver en fejl. */
export const MAKS_SIDE = 1000;

/**
 * toer:      læser i Minuba, men sender ingen skrivekald.
 * testkunde: skriver kun på testkunden (se opretSag).
 * kladde:    opretter kladder på de rigtige kunder.
 */
export type SkriveTilstand = "toer" | "testkunde" | "kladde";

/** De eneste skrivekald, adapteren kan lave. Godkendelse, fakturering og sletning findes med vilje ikke. */
export type SkriveSti = "Address" | "Order" | "File";
const SKRIVESTIER: readonly string[] = ["Address", "Order", "File"] satisfies SkriveSti[];

export type Parametre = Record<string, string | number | boolean | readonly string[] | null | undefined>;
export interface Fil {
  navn: string;
  contentType: string;
  indhold: Uint8Array;
}

/** Én linje i loggen pr. skrivekald. Værdier med lejerdata er ikke med, kun feltets navn. */
export interface SkriveLog {
  sti: SkriveSti;
  toer: boolean;
  /** Id'er og rekv.nr. */
  felter: Record<string, string>;
  /** Navne på de øvrige felter, der blev sendt. */
  oevrigeFelter: string[];
  filer: { contentType: string; bytes: number }[];
  status: number | null;
  entityId: string | null;
  fejl: string | null;
}
const LOGGES = new Set(["clientId", "orderId", "orderTypeId", "departmentId", "contactAddressId", "deliveryAddressId", "responsibleId", "userId", "reqno", "addressType"]);

export class MinubaFejl extends Error {
  override name = "MinubaFejl";
  constructor(
    besked: string,
    /** Skrivekaldet kan være gennemført, selv om svaret ikke kom frem. Må ikke prøves igen uden en ny dubletkontrol. */
    readonly uvist = false,
    readonly status: number | null = null,
  ) {
    super(besked);
  }
}

export interface KlientOpsaetning {
  login: Pick<MinubaLogin, "accessToken" | "glem">;
  tilstand: SkriveTilstand;
  log: (linje: SkriveLog) => void;
  fetch?: typeof fetch;
  /** Pause mellem forsøg på læsekald, i millisekunder. */
  pause?: (ms: number) => Promise<void>;
}

const Svar = z
  .object({
    success: z.union([z.string(), z.boolean()]).optional(),
    totalCount: z.number().optional(),
    entityid: z.string().optional(),
    errors: z.array(z.object({ message: z.string().optional(), parameter: z.string().optional() }).passthrough()).optional(),
  })
  .passthrough();
type Svar = z.infer<typeof Svar>;

function formdata(p: Parametre): URLSearchParams {
  const ud = new URLSearchParams();
  for (const [k, v] of Object.entries(p)) {
    if (v === undefined || v === null) continue;
    if (typeof v === "object") for (const x of v) ud.append(k, x);
    else ud.set(k, String(v));
  }
  return ud;
}

export class MinubaKlient {
  private toerNr = 0;
  constructor(private readonly o: KlientOpsaetning) {}

  get tilstand(): SkriveTilstand {
    return this.o.tilstand;
  }

  /**
   * Henter alle rækker. Minuba bladrer med `start` (antal rækker, der springes over); `page` og `offset` ignoreres.
   * Kommer der færre rækker end totalCount, er svaret ufuldstændigt, og så er en fejl bedre end en overset dublet.
   */
  async hentAlle<T extends z.ZodTypeAny>(sti: string, felt: string, type: T, parametre: Parametre = {}): Promise<z.output<T>[]> {
    const raekker = new Map<string, z.output<T>>();
    let laest = 0;
    for (;;) {
      const svar = await this.laes(sti, { ...parametre, limit: MAKS_SIDE, start: laest || undefined });
      const side = z.array(z.unknown()).parse(svar[felt] ?? []);
      for (const r of side) raekker.set(z.object({ id: z.string() }).parse(r).id.toLowerCase(), type.parse(r));
      laest += side.length;
      const total = svar.totalCount;
      if (total === undefined) throw new MinubaFejl(`Minuba svarede uden totalCount på ${sti}`);
      if (raekker.size >= total) return [...raekker.values()];
      if (side.length === 0 || laest >= total) throw new MinubaFejl(`Minuba gav ${raekker.size} af ${total} rækker på ${sti}`);
    }
  }

  private async laes(sti: string, parametre: Parametre): Promise<Svar> {
    const url = `${MINUBA_API}/${sti}?${formdata(parametre)}`;
    for (let forsoeg = 1; ; forsoeg++) {
      try {
        return await this.kald(`GET ${sti}`, url, { method: "GET" });
      } catch (e) {
        const midlertidig = e instanceof MinubaFejl && (e.status === null || e.status === 429 || e.status >= 500);
        if (!midlertidig || forsoeg >= 3) throw e;
        await (this.o.pause ?? ((ms) => new Promise((r) => setTimeout(r, ms))))(forsoeg * 2000);
      }
    }
  }

  /** Opretter noget i Minuba og giver id'et tilbage. Prøver aldrig selv igen, for det kan give dobbeltsager. */
  async opret(sti: SkriveSti, parametre: Parametre, fil?: Fil): Promise<string> {
    if (!SKRIVESTIER.includes(sti)) throw new MinubaFejl(`Skrivekald til ${sti} er ikke tilladt`);
    const form = formdata(parametre);
    const toer = this.o.tilstand === "toer";
    const linje: SkriveLog = {
      sti,
      toer,
      felter: Object.fromEntries([...new Set(form.keys())].filter((k) => LOGGES.has(k)).map((k) => [k, form.getAll(k).join(",")])),
      oevrigeFelter: [...new Set(form.keys())].filter((k) => !LOGGES.has(k)),
      filer: fil ? [{ contentType: fil.contentType, bytes: fil.indhold.byteLength }] : [],
      status: null,
      entityId: null,
      fejl: null,
    };
    if (toer) {
      this.o.log(linje);
      return `TOER-${++this.toerNr}`;
    }

    let body: FormData | URLSearchParams = form;
    if (fil) {
      body = new FormData();
      for (const [k, v] of form) body.append(k, v);
      body.append("file1", new Blob([new Uint8Array(fil.indhold)], { type: fil.contentType }), fil.navn);
    }
    try {
      const svar = await this.kald(`POST ${sti}`, `${MINUBA_API}/${sti}`, { method: "POST", body });
      linje.status = 200;
      if (!svar.entityid) throw new MinubaFejl(`Minuba svarede uden id på POST ${sti}`, true, 200);
      linje.entityId = svar.entityid;
      return svar.entityid;
    } catch (e) {
      if (e instanceof MinubaFejl) linje.status = e.status;
      linje.fejl = e instanceof Error ? e.message : String(e);
      throw e;
    } finally {
      this.o.log(linje);
    }
  }

  private async kald(navn: string, url: string, init: RequestInit): Promise<Svar> {
    const skriver = init.method !== "GET";
    for (let forsoeg = 1; ; forsoeg++) {
      const token = await this.o.login.accessToken();
      let status: number | null = null;
      let tekst: string;
      try {
        const res = await (this.o.fetch ?? fetch)(url, {
          ...init,
          headers: { Authorization: `Bearer ${token}`, Accept: "application/json" },
          signal: AbortSignal.timeout(60_000),
        });
        status = res.status;
        tekst = await res.text();
      } catch {
        throw new MinubaFejl(`${navn}: ingen svar fra Minuba`, skriver, status);
      }
      if (status === 401 && forsoeg === 1) {
        // Afvist, før noget blev udført, så også et skrivekald kan sendes igen med et nyt token.
        this.o.login.glem(token);
        continue;
      }
      let data: Svar | null = null;
      try {
        data = Svar.parse(JSON.parse(tekst));
      } catch {
        /* ikke JSON */
      }
      if (status < 200 || status > 299) throw new MinubaFejl(`${navn}: HTTP ${status}${grunde(data)}`, skriver && status >= 500, status);
      if (!data) throw new MinubaFejl(`${navn}: uforståeligt svar fra Minuba`, skriver, status);
      // Minuba svarer HTTP 200 med success "false", når kaldet er afvist.
      if (String(data.success) !== "true") throw new MinubaFejl(`${navn}: afvist af Minuba${grunde(data)}`, false, status);
      return data;
    }
  }
}

const grunde = (d: Svar | null): string => {
  const g = d?.errors?.map((e) => [e.parameter, e.message].filter(Boolean).join(": ")).filter(Boolean) ?? [];
  return g.length ? ` (${g.join("; ")})` : "";
};
