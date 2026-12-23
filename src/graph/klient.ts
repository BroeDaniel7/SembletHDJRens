import { z } from "zod";
import type { OAuthLogin } from "../oauth.js";

export const GRAPH_API = "https://graph.microsoft.com/v1.0";

/**
 * laes:  henter mails, men markerer, flytter og sender intet.
 * skriv: må ændre postkassen og sende mails.
 */
export type GraphTilstand = "laes" | "skriv";

/** Én linje i loggen pr. ændring. Emne og indhold er aldrig med. */
export interface GraphLog {
  handling: "laest" | "flyttet" | "sendt";
  /** Sand, når ændringen kun er logget, ikke udført. */
  toer: boolean;
  internetMessageId?: string;
  modtagere?: string[];
  ordrenr?: number;
  fejl: string | null;
}

export class GraphFejl extends Error {
  override name = "GraphFejl";
  constructor(
    besked: string,
    /** null: intet svar fra Microsoft. */
    readonly status: number | null = null,
    /** Mailen kan være sendt, selv om svaret ikke kom frem. Må ikke sendes igen automatisk. */
    readonly uvist = false,
  ) {
    super(besked);
  }
}

export interface GraphOpsaetning {
  login: Pick<OAuthLogin, "accessToken" | "glem">;
  /** Den fælles postkasse, fx spuling@hdjke.dk. */
  postkasse: string;
  /** Der må kun sendes til disse domæner, så en fejl aldrig kan give en mail til en kunde. */
  egneDomaener: readonly string[];
  tilstand: GraphTilstand;
  log: (linje: GraphLog) => void;
  fetch?: typeof fetch;
  pause?: (ms: number) => Promise<void>;
}

interface Kald {
  metode?: "GET" | "POST" | "PATCH";
  body?: unknown;
  headers?: Record<string, string>;
  /** Kan kaldet gentages uden skade? Gælder ikke send og flyt. */
  gentages: boolean;
}

const Side = z.looseObject({ value: z.array(z.unknown()), "@odata.nextLink": z.string().optional() });

/** De rå kald til Microsoft Graph: token, nye forsøg, sider og fejl. */
export class GraphKlient {
  constructor(readonly o: GraphOpsaetning) {}

  /** Stien til den fælles postkasse. */
  get postkasse(): string {
    return `/users/${encodeURIComponent(this.o.postkasse)}`;
  }

  async json<T extends z.ZodType>(sti: string, type: T, kald: Partial<Kald> = {}): Promise<z.output<T>> {
    const res = await this.kald(sti, { gentages: true, ...kald });
    return type.parse(await res.json());
  }

  async alle<T extends z.ZodType>(sti: string, type: T, headers?: Record<string, string>): Promise<z.output<T>[]> {
    const ud: z.output<T>[] = [];
    for (let naeste: string | undefined = sti; naeste; ) {
      const side: z.output<typeof Side> = await this.json(naeste, Side, { headers });
      ud.push(...side.value.map((v) => type.parse(v)));
      naeste = side["@odata.nextLink"];
    }
    return ud;
  }

  async bytes(sti: string): Promise<Uint8Array> {
    return new Uint8Array(await (await this.kald(sti, { gentages: true })).arrayBuffer());
  }

  async kald(sti: string, { metode = "GET", body, headers, gentages }: Kald): Promise<Response> {
    const url = sti.startsWith("https://") ? sti : `${GRAPH_API}${sti}`;
    // Næste side kommer som en hel adresse fra svaret. Tokenet må kun sendes til Microsoft Graph.
    if (new URL(url).origin !== new URL(GRAPH_API).origin) throw new GraphFejl("Uventet adresse i svaret fra Microsoft");
    const navn = `${metode} ${new URL(url).pathname.replace(/^\/v1\.0/, "").replace(/\/[^/]{40,}/g, "/…")}`;
    let nytToken = false;
    for (let forsoeg = 1; ; ) {
      const token = await this.o.login.accessToken();
      let res: Response | null = null;
      try {
        res = await (this.o.fetch ?? fetch)(url, {
          method: metode,
          headers: { Authorization: `Bearer ${token}`, ...(body === undefined ? {} : { "Content-Type": "application/json" }), ...headers },
          body: body === undefined ? undefined : JSON.stringify(body),
          signal: AbortSignal.timeout(60_000),
        });
      } catch {
        /* intet svar */
      }
      if (res?.ok) return res;
      if (res?.status === 401 && !nytToken) {
        nytToken = true;
        this.o.login.glem(token);
        continue;
      }
      const status = res?.status ?? null;
      const midlertidig = status === null || status >= 500;
      // 429 er afvist, før noget blev udført, så det kan altid prøves igen.
      if ((status === 429 || (midlertidig && gentages)) && forsoeg < 3) {
        const vent = Number(res?.headers.get("retry-after"));
        await (this.o.pause ?? ((ms) => new Promise((r) => setTimeout(r, ms))))(Math.min(vent > 0 ? vent : forsoeg * 2, 60) * 1000);
        forsoeg++;
        continue;
      }
      if (!res) throw new GraphFejl(`${navn}: intet svar fra Microsoft`, null, !gentages);
      // Kun fejlkoden. Microsofts fejltekst kan gentage indhold fra mailen.
      const kode = z.object({ error: z.object({ code: z.string() }) }).safeParse(await res.json().catch(() => null));
      throw new GraphFejl(`${navn}: HTTP ${status}${kode.success ? ` ${kode.data.error.code}` : ""}`, status, midlertidig && !gentages);
    }
  }
}
