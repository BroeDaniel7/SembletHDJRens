import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

export const MINUBA_TOKEN_URL = "https://auth.minuba.dk/oauth2/token";

/** Hvor refresh-tokenet ligger. Minuba kan udstede et nyt ved hver fornyelse, og så virker det gamle ikke længere. */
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
    private readonly startToken?: string,
  ) {}

  async hent(): Promise<string> {
    const token = existsSync(this.sti) ? readFileSync(this.sti, "utf8").trim() : this.startToken?.trim();
    if (!token) throw new Error("Der er intet Minuba-refresh-token. Udfyld MINUBA_REFRESH_TOKEN i .env");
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

/** Fejl i login. Kræver, at Daniel gør noget, så workeren skal sende en fejlmail. */
export class MinubaLoginFejl extends Error {
  override name = "MinubaLoginFejl";
}

export interface MinubaLoginOpsaetning {
  clientId: string;
  clientSecret: string;
  lager: TokenLager;
  fetch?: typeof fetch;
  nu?: () => number;
}

/** OAuth2 med refresh-token. Access-tokenet holdes kun i hukommelsen. */
export class MinubaLogin {
  private access: { token: string; udloeber: number } | null = null;
  private iGang: Promise<string> | null = null;

  constructor(private readonly o: MinubaLoginOpsaetning) {}

  async accessToken(): Promise<string> {
    if (this.access && this.access.udloeber > this.nu() + 60_000) return this.access.token;
    // Kun én fornyelse ad gangen: to samtidige ville bruge det samme refresh-token.
    this.iGang ??= this.forny().finally(() => (this.iGang = null));
    return this.iGang;
  }

  /** Glem et access-token, som Minuba har afvist. Et nyere token bliver ikke smidt væk. */
  glem(token: string): void {
    if (this.access?.token === token) this.access = null;
  }

  private nu(): number {
    return (this.o.nu ?? Date.now)();
  }

  private async forny(): Promise<string> {
    const gammelt = await this.o.lager.hent();
    const res = await (this.o.fetch ?? fetch)(MINUBA_TOKEN_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        Authorization: `Basic ${Buffer.from(`${this.o.clientId}:${this.o.clientSecret}`).toString("base64")}`,
      },
      body: new URLSearchParams({ grant_type: "refresh_token", refresh_token: gammelt }),
      signal: AbortSignal.timeout(30_000),
    });
    // Svaret kan indeholde tokens, så det kommer aldrig med i fejlteksten.
    if (!res.ok) throw new MinubaLoginFejl(`Minuba afviste login (HTTP ${res.status})`);
    const svar = (await res.json()) as { access_token?: string; refresh_token?: string; expires_in?: number | string };
    if (!svar.access_token) throw new MinubaLoginFejl("Minuba svarede uden access-token");
    if (svar.refresh_token && svar.refresh_token !== gammelt) await this.o.lager.gem(svar.refresh_token);
    this.access = { token: svar.access_token, udloeber: this.nu() + Number(svar.expires_in ?? 3600) * 1000 };
    return svar.access_token;
  }
}
