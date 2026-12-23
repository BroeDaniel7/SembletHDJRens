import type { ClaudeSvar } from "../claude/svar.js";
import type { Db } from "./db.js";

export type Tilstand = "skygge" | "test" | "kladde";
export type Status = "i_gang" | "venter_claude" | "venter_kunde" | "faerdig";

export interface MailRaekke {
  internet_message_id: string;
  status: Status;
  vej: string | null;
  claude_ref: string | null;
  claude_svar: ClaudeSvar | null;
  /** Sat lige før Minuba bliver bedt om at oprette sagen. Er den sat uden ordre_id, kan sagen være oprettet. */
  opretter_siden: Date | null;
  ordre_id: string | null;
  ordrenr: number | null;
  forsoeg: number;
}
export type Aendring = Partial<
  Pick<MailRaekke, "status" | "vej" | "claude_ref" | "claude_svar" | "opretter_siden" | "ordre_id" | "ordrenr" | "forsoeg"> & {
    kunde: string | null;
    rekv_nr: string | null;
    aarsag: string | null;
    sidste_fejl: string | null;
  }
>;

const GEMMES_DAGE = 30;

/** Hvad der er sket med hver mail. Tilstandene er adskilt, så en mail set i skygge stadig bliver behandlet i drift. */
export class Lager {
  constructor(
    private readonly db: Db,
    readonly tilstand: Tilstand,
  ) {}

  async status(id: string): Promise<Status | null> {
    const [r] = await this.db.query<{ status: Status }>("select status from mails where tilstand = $1 and internet_message_id = $2", [this.tilstand, id]);
    return r?.status ?? null;
  }

  async hent(id: string, modtaget: string): Promise<MailRaekke> {
    await this.db.query("insert into mails (tilstand, internet_message_id, modtaget) values ($1, $2, $3) on conflict do nothing", [this.tilstand, id, modtaget]);
    const [r] = await this.db.query<MailRaekke>("select * from mails where tilstand = $1 and internet_message_id = $2", [this.tilstand, id]);
    return r!;
  }

  async venterPaaSvar(ref: string): Promise<string | null> {
    const [r] = await this.db.query<{ internet_message_id: string }>(
      "select internet_message_id from mails where tilstand = $1 and claude_ref = $2 and status = 'venter_claude'",
      [this.tilstand, ref],
    );
    return r?.internet_message_id ?? null;
  }

  /** Feltnavnene kommer kun fra koden. */
  async ret(id: string, a: Aendring): Promise<void> {
    const felter = Object.entries(a);
    const saet = felter.map(([f], i) => `${f} = $${i + 3}${f === "claude_svar" ? "::jsonb" : ""}`);
    await this.db.query(`update mails set ${saet.join(", ")}, opdateret = now() where tilstand = $1 and internet_message_id = $2`, [
      this.tilstand,
      id,
      ...felter.map(([f, v]) => (f === "claude_svar" && v ? JSON.stringify(v) : v)),
    ]);
  }

  /** Mailen skal ikke ses på igen, og Claudes svar med lejerdata slettes. */
  faerdig(id: string, a: Aendring = {}): Promise<void> {
    return this.ret(id, { ...a, status: "faerdig", claude_svar: null, sidste_fejl: null });
  }

  /** Sager, der har ventet for længe på en ny kunde eller et svar, opgives. Et menneske har fået besked om dem. */
  async rydOp(): Promise<void> {
    await this.db.query(
      `update mails set status = 'faerdig', claude_svar = null, opdateret = now()
       where tilstand = $1 and status in ('venter_kunde', 'venter_claude') and oprettet < now() - make_interval(days => $2)`,
      [this.tilstand, GEMMES_DAGE],
    );
  }

  /** Falsk, når beskeden er sendt før eller måske er sendt. */
  async reserverBesked(noegle: string, slags: string): Promise<boolean> {
    const r = await this.db.query(
      "insert into beskeder (tilstand, noegle, slags, status) values ($1, $2, $3, 'sender') on conflict do nothing returning noegle",
      [this.tilstand, noegle, slags],
    );
    return r.length > 0;
  }

  async beskedStatus(noegle: string, slags: string, status: "sendt" | "uvist" | null): Promise<void> {
    const p = [this.tilstand, noegle, slags];
    if (status) await this.db.query("update beskeder set status = $4 where tilstand = $1 and noegle = $2 and slags = $3", [...p, status]);
    else await this.db.query("delete from beskeder where tilstand = $1 and noegle = $2 and slags = $3", p);
  }

  /** Beskeder fra en kørsel, der blev afbrudt midt i en afsendelse. Kun én kørsel kører ad gangen, så ingen er i gang nu. */
  async afbrudteBeskeder(): Promise<number> {
    return (await this.db.query("update beskeder set status = 'uvist' where tilstand = $1 and status = 'sender' returning noegle", [this.tilstand])).length;
  }

  /** Sand, når fejlen ikke er meldt det sidste døgn. */
  async nyFejl(noegle: string): Promise<boolean> {
    const r = await this.db.query(
      `insert into driftsfejl (noegle) values ($1) on conflict (noegle) do update set meldt = now()
       where driftsfejl.meldt < now() - interval '1 day' returning noegle`,
      [`${this.tilstand}:${noegle}`],
    );
    return r.length > 0;
  }
  async glemFejl(noegle?: string): Promise<void> {
    if (noegle) await this.db.query("delete from driftsfejl where noegle = $1", [`${this.tilstand}:${noegle}`]);
    else await this.db.query("delete from driftsfejl where starts_with(noegle, $1)", [`${this.tilstand}:`]);
  }

  /** Målene: antal mails pr. vej og status. */
  maal(): Promise<{ vej: string | null; status: string; antal: number }[]> {
    return this.db.query("select vej, status, count(*)::int as antal from mails where tilstand = $1 group by vej, status order by vej, status", [this.tilstand]);
  }
}
