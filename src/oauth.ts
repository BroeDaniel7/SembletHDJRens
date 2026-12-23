import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

/** Hvor refresh-tokenet ligger. Tjenesten kan udstede et nyt ved hver fornyelse, og det er det nyeste, der skal bruges. */
export interface TokenLager {
  hent(): Promise<string>;
  gem(refreshToken: string): Promise<void>;
}

/**
 * Token i en lokal fil (rettighed 600). Findes filen ikke, bruges start-tokenet fra .env.
 * Databasen i trin 5 kan få sit eget lager med samme to metoder.
 */
export class FilTokenLager implements TokenLager {
  constructor(
    private readonly sti: string,
    private readonly startToken: string | undefined,
    /** Navnet på start-tokenet i .env, til fejlteksten. */
    private readonly miljoeNavn: string,
  ) {}

  async hent(): Promise<string> {
    const token = existsSync(this.sti) ? readFileSync(this.sti, "utf8").trim() : this.startToken?.trim();
    if (!token) throw new Error(`Der er intet refresh-token. Udfyld ${this.miljoeNavn} i .env`);
    return token;
  }

  async gem(refreshToken: string): Promise<void> {
    mkdirSync(dirname(this.sti), { recursive: true, mode: 0o700 });
    // Skriv til en midlertidig fil først, så et afbrudt skriv ikke ødelægger det eneste gyldige token.
    const midlertidig = `${this.sti}.ny`;
    writeFileSync(midlertidig, refreshToken, { mode: 0o600 });
    chmodSync(midlertidig, 0o600);
    renameSync(midlertidig, this.sti);
  }
}

/** Login fejlede. Er `kraeverLogin` sand, hjælper et nyt forsøg ikke: Daniel skal logge ind igen eller rette nøglerne. */
export class LoginFejl extends Error {
  override name = "LoginFejl";
  constructor(
    besked: string,
    readonly kraeverLogin: boolean,
  ) {
    super(besked);
  }
}

export interface OAuthOpsaetning {
  /** Tjenestens navn i fejltekster. */
  tjeneste: string;
  url: string;
  headers?: Record<string, string>;
  /** Ekstra felter i kaldet, fx client_id og scope. */
  felter?: Record<string, string>;
  lager: TokenLager;
  fetch?: typeof fetch;
  nu?: () => number;
}

/** OAuth2 med refresh-token. Access-tokenet holdes kun i hukommelsen. */
export class OAuthLogin {
  private access: { token: string; udloeber: number } | null = null;
  private iGang: Promise<string> | null = null;

  constructor(private readonly o: OAuthOpsaetning) {}

  async accessToken(): Promise<string> {
    if (this.access && this.access.udloeber > this.nu() + 60_000) return this.access.token;
    // Kun én fornyelse ad gangen: to samtidige ville bruge det samme refresh-token.
    this.iGang ??= this.forny().finally(() => (this.iGang = null));
    return this.iGang;
  }

  /** Glem et access-token, som tjenesten har afvist. Et nyere token bliver ikke smidt væk. */
  glem(token: string): void {
    if (this.access?.token === token) this.access = null;
  }

  private nu(): number {
    return (this.o.nu ?? Date.now)();
  }

  private async forny(): Promise<string> {
    const { tjeneste } = this.o;
    const gammelt = await this.o.lager.hent();
    const res = await (this.o.fetch ?? fetch)(this.o.url, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded", ...this.o.headers },
      body: new URLSearchParams({ ...this.o.felter, grant_type: "refresh_token", refresh_token: gammelt }),
      signal: AbortSignal.timeout(30_000),
    });
    const svar = (await res.json().catch(() => ({}))) as { access_token?: string; refresh_token?: string; expires_in?: number | string; error?: unknown };
    if (!res.ok) {
      // Svaret kan indeholde tokens og kontonavne, så kun den korte fejlkode kommer med, fx invalid_grant.
      const kode = typeof svar.error === "string" && /^[a-z_]{1,40}$/.test(svar.error) ? `, ${svar.error}` : "";
      throw new LoginFejl(`${tjeneste} afviste login (HTTP ${res.status}${kode})`, res.status === 400 || res.status === 401);
    }
    if (!svar.access_token) throw new LoginFejl(`${tjeneste} svarede uden access-token`, false);
    if (svar.refresh_token && svar.refresh_token !== gammelt) await this.o.lager.gem(svar.refresh_token);
    this.access = { token: svar.access_token, udloeber: this.nu() + Number(svar.expires_in ?? 3600) * 1000 };
    return svar.access_token;
  }
}
