import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import type { Fil } from "../fil.js";
import type { MailInput } from "../mail/types.js";
import type { TenantConfig } from "../tenant.js";
import { ClaudeSvar, INSTRUKS, mailTekst } from "./svar.js";

const BILLEDTYPER = ["image/jpeg", "image/png", "image/gif", "image/webp"] as const;
type Billedtype = (typeof BILLEDTYPER)[number];
/** Anthropic tager højst 32 MB pr. kald, og filerne fylder en tredjedel mere, når de sendes. */
const MAKS_FILER = 20_000_000;

/** Én linje i loggen pr. kald. Mailens indhold er aldrig med. */
export interface ClaudeLog {
  handling: "claude";
  internetMessageId: string;
  model: string;
  inputTokens: number | null;
  outputTokens: number | null;
  fejl: string | null;
}

export type ReserveSvar =
  | { status: "svar"; svar: ClaudeSvar }
  /** Nede, over loftet eller et ubrugeligt svar. Mailen skal til manuel behandling. */
  | { status: "intet_svar"; aarsag: string };

export interface ReserveMail {
  internetMessageId: string;
  input: MailInput;
  filer: readonly Fil[];
}

export interface ReserveOpsaetning {
  klient: Pick<Anthropic, "messages">;
  model: string;
  log: (linje: ClaudeLog) => void;
}

/** Claude som reserve: ét spørgsmål pr. mail, uden værktøjer, med svar i et fast skema. Kaster aldrig fejl på grund af Claude. */
export class ClaudeReserve {
  constructor(private readonly o: ReserveOpsaetning) {}

  async spoerg(mail: ReserveMail): Promise<ReserveSvar> {
    if (mail.filer.reduce((sum, f) => sum + f.indhold.byteLength, 0) > MAKS_FILER) return { status: "intet_svar", aarsag: "Filerne er for store til Claude" };
    const blokke: Anthropic.ContentBlockParam[] = [];
    for (const f of mail.filer) {
      const data = Buffer.from(f.indhold).toString("base64");
      if (f.contentType === "application/pdf") blokke.push({ type: "document", source: { type: "base64", media_type: "application/pdf", data } });
      else if ((BILLEDTYPER as readonly string[]).includes(f.contentType)) {
        blokke.push({ type: "image", source: { type: "base64", media_type: f.contentType as Billedtype, data } });
      } else return { status: "intet_svar", aarsag: `Claude kan ikke læse filtypen ${f.contentType}` };
    }
    blokke.push({ type: "text", text: mailTekst(mail.input) });

    const linje: ClaudeLog = { handling: "claude", internetMessageId: mail.internetMessageId, model: this.o.model, inputTokens: null, outputTokens: null, fejl: null };
    try {
      const svar = await this.o.klient.messages.parse(
        {
          model: this.o.model,
          max_tokens: 16_000,
          system: INSTRUKS,
          messages: [{ role: "user", content: blokke }],
          output_config: { effort: "medium", format: zodOutputFormat(ClaudeSvar) },
        },
        { timeout: 120_000 },
      );
      linje.inputTokens = svar.usage.input_tokens;
      linje.outputTokens = svar.usage.output_tokens;
      if (svar.stop_reason === "end_turn" && svar.parsed_output) return { status: "svar", svar: svar.parsed_output };
      linje.fejl = `Intet brugbart svar (${svar.stop_reason})`;
      return { status: "intet_svar", aarsag: "Claude gav ikke et brugbart svar" };
    } catch (e) {
      if (!(e instanceof Anthropic.AnthropicError)) throw e;
      // Fejlteksten er ikke med i loggen, for den kan gentage noget af svaret.
      if (!(e instanceof Anthropic.APIError)) {
        linje.fejl = "Svaret passer ikke til skemaet";
        return { status: "intet_svar", aarsag: "Claude gav ikke et brugbart svar" };
      }
      linje.fejl = e.status ? `HTTP ${e.status}${e.type ? ` ${e.type}` : ""}` : "Intet svar";
      return { status: "intet_svar", aarsag: `Claude kunne ikke bruges (${linje.fejl})` };
    } finally {
      this.o.log(linje);
    }
  }
}

/** Reserven ud fra .env. Null, når den er slået fra i kundeopsætningen, eller der ikke er en nøgle. */
export function claudeFraMiljoe(
  env: NodeJS.ProcessEnv,
  tenant: TenantConfig,
  log: (linje: ClaudeLog) => void = (l) => console.log(JSON.stringify({ claude: l })),
): ClaudeReserve | null {
  const apiKey = env.ANTHROPIC_API_KEY?.trim();
  if (!tenant.claudeReserve || !apiKey) return null;
  return new ClaudeReserve({ klient: new Anthropic({ apiKey }), model: env.CLAUDE_MODEL?.trim() || "claude-sonnet-5-5", log });
}
