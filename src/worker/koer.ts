import { randomBytes } from "node:crypto";
import { indsaetMail, laesIndsatSvar, svarRef } from "../claude/mellemled.js";
import type { ClaudeReserve } from "../claude/reserve.js";
import { TVIVL } from "../claude/svar.js";
import { GraphFejl, hentMails, manuelMail, markerBehandlet, nySagMail, sendMail, type GraphKlient, type HentetMail, type NyMail } from "../graph/index.js";
import type { HentValg } from "../graph/postkasse.js";
import { afgoer, type Afgoerelse, type TilMenneske } from "../mail/afgoer.js";
import { gemEksempel } from "../mail/eksempel.js";
import { afsenderNavn, alTekst, naevnerKendtKunde, oprindeligAfsender } from "../mail/kunde.js";
import { mailAdresse, udenKodeord } from "../mail/text.js";
import { erRens } from "../mail/vurder.js";
import type { Fil } from "../fil.js";
import { brugerMail, faerdiggoerSag, findKunde, HalvfaerdigSag, hentKunder, kunderITekst, MinubaFejl, opretSag, ordreLink, soegenavn, type MinubaKlient, type SagResultat } from "../minuba/index.js";
import { LoginFejl } from "../oauth.js";
import type { TenantConfig } from "../tenant.js";
import type { Aendring, Lager, MailRaekke } from "./lager.js";

/** To timer med en kørsel hvert kvarter. Derefter får et menneske mailen. */
export const MAKS_FORSOEG = 8;

/** Én linje pr. mail pr. kørsel. Ingen lejerdata. */
export interface KoerselLog {
  handling: string;
  internetMessageId?: string;
  kunde?: string | null;
  rekvNr?: string | null;
  aarsag?: string;
  ordrenr?: number;
  antal?: number;
  fejl?: string;
}

export interface Koersel {
  tenant: TenantConfig;
  lager: Lager;
  graph: GraphKlient;
  minuba: MinubaKlient;
  reserve: Pick<ClaudeReserve, "spoerg"> | null;
  /** Mails, reglerne ikke klarede, gemmes her. */
  eksempelMappe?: string;
  /** Ældre mails i indbakken røres ikke. */
  siden?: Date;
  /** Kun mails fra testafsendere (npm run proev). */
  kunTestAfsendere?: boolean;
  log: (linje: KoerselLog) => void;
  pdfTekst?: HentValg["pdfTekst"];
  ocrTekst?: HentValg["ocrTekst"];
}

const besked = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Årsagen uden citater fra mailen, for de kan være lejerdata. */
export const tilLog = (aarsager: readonly string[]): string =>
  aarsager.map((a) => (a.startsWith(TVIVL) ? "Claude er i tvivl" : a.replace(/"[^"]*"/g, '"…"').replace(/[\w.+-]+@/g, "…@"))).join("; ");

/** Er rekvisitionen selve mailen (fx SAB), gemmes teksten på sagen som dokumentation. */
export function rekvisition(m: HentetMail): Fil[] {
  if (m.filer.length) return m.filer;
  const { from, subject, body } = m.input;
  // BOM, så Windows viser æ, ø og å rigtigt.
  const tekst = `\uFEFFFra: ${from}\r\nEmne: ${subject}\r\nModtaget: ${m.modtaget}\r\n\r\n${udenKodeord(body).replace(/\r?\n/g, "\r\n")}`;
  return [{ navn: "rekvisition.txt", contentType: "text/plain", indhold: new TextEncoder().encode(tekst) }];
}

const somTest = (mail: NyMail, slags: string): NyMail => ({
  ...mail,
  emne: `TEST: ${mail.emne}`,
  tekst: slags === "ny_sag" ? `Dette er en test. Sagen er en kladde med TEST foran, og den rigtige sag skal stadig oprettes af kontoret.\n\n${mail.tekst}` : mail.tekst,
});

class Dispatcher {
  private fejl = 0;
  /** En fejl, Daniel ikke har fået en mail om. */
  uset = false;
  /** Minubas kunder, hentet højst én gang pr. kørsel. */
  private kunder?: ReturnType<typeof hentKunder>;
  constructor(private readonly k: Koersel) {}

  async koer(): Promise<void> {
    const { lager } = this.k;
    await lager.rydOp();
    const afbrudte = await lager.afbrudteBeskeder();
    if (afbrudte) await this.meldFejl("afbrudt-besked", `${afbrudte} beskeder blev måske ikke sendt, fordi appen blev afbrudt.`);

    const mails: HentetMail[] = [];
    try {
      const springOver = async (id: string) => (await lager.status(id)) === "faerdig";
      for await (const m of hentMails(this.k.graph, { siden: this.k.siden, springOver, pdfTekst: this.k.pdfTekst, ocrTekst: this.k.ocrTekst })) mails.push(m);
    } catch (e) {
      if (e instanceof LoginFejl) throw e;
      await this.meldFejl(this.noegle(e), `Mails kunne ikke hentes: ${besked(e)}`);
    }

    const mellemled = this.mellemled();
    const erSvar = (m: HentetMail) => mellemled !== null && mailAdresse(m.input.from) === mellemled && svarRef(m.input.subject) !== null;
    // Svarene først, så sagerne kan blive færdige i samme kørsel.
    for (const m of mails.filter(erSvar)) await this.forsoeg(m, () => this.modtagSvar(m), false);
    const rekvisitioner = mails.filter((m) => !erSvar(m));
    const klar = rekvisitioner.filter((m) => this.maaBehandles(m));
    if (klar.length < rekvisitioner.length) this.k.log({ handling: "sprunget_over", antal: rekvisitioner.length - klar.length, aarsag: "Afsenderen er ikke testafsender" });
    for (const m of klar) await this.forsoeg(m, () => this.behandl(m), true);
    if (!this.fejl) await lager.glemFejl();
  }

  private maaBehandles(m: HentetMail): boolean {
    return !this.k.kunTestAfsendere || this.fraTestAfsender(m);
  }

  private fraTestAfsender(m: HentetMail): boolean {
    return this.k.tenant.testAfsendere.includes(mailAdresse(m.input.from));
  }

  /**
   * I testtilstand bliver kundernes egne mails liggende ulæste i indbakken, for den rigtige sag skal kontoret stadig oprette.
   * De behandles kun én gang alligevel, for databasen husker dem.
   */
  private async ryd(m: HentetMail): Promise<void> {
    if (this.k.lager.tilstand === "test" && !this.fraTestAfsender(m)) return;
    await markerBehandlet(this.k.graph, m.internetMessageId);
  }

  /** Adressen på den, der sætter spørgsmål ind i Claude, når der ikke er en API-nøgle. */
  private mellemled(): string | null {
    const { tenant, reserve, lager } = this.k;
    if (reserve || !tenant.claudeReserve || !tenant.claudeViaMail || lager.tilstand === "skygge") return null;
    return tenant.brugere[tenant.claudeViaMail]?.mail?.toLowerCase() ?? null;
  }

  /** En fejl i én mail må ikke stoppe de andre. Kun et afvist login stopper hele kørslen. */
  private async forsoeg(m: HentetMail, goer: () => Promise<void>, taeller: boolean): Promise<void> {
    const { lager, log } = this.k;
    try {
      await goer();
    } catch (e) {
      if (e instanceof LoginFejl) throw e;
      const fejl = besked(e);
      log({ handling: "fejl", internetMessageId: m.internetMessageId, fejl });
      await this.meldFejl(this.noegle(e), `En mail kunne ikke behandles. Appen prøver igen ved næste kørsel. Fejlen er: ${fejl}`);
      if (!taeller) return;
      const r = await lager.hent(m.internetMessageId, m.modtaget);
      await lager.ret(m.internetMessageId, { forsoeg: r.forsoeg + 1, sidste_fejl: fejl });
      if (r.forsoeg + 1 >= MAKS_FORSOEG) await this.opgiv(m, r, fejl);
    }
  }

  private async opgiv(m: HentetMail, r: MailRaekke, fejl: string): Promise<void> {
    const kladde = r.ordrenr ? `Sag ${r.ordrenr} er oprettet i Minuba` : r.ordre_id || r.opretter_siden ? "Sagen kan være oprettet i Minuba" : null;
    try {
      await this.tilMenneske(m, { vej: "fejl", aarsager: [`Appen har prøvet ${MAKS_FORSOEG} gange. Fejlen er: ${fejl}`, ...(kladde ? [kladde] : [])], udtraek: null });
    } catch (e) {
      if (e instanceof LoginFejl) throw e;
      // Mailen kunne heller ikke sendes. Rækken er ikke færdig, så næste kørsel prøver igen.
      this.k.log({ handling: "fejl", internetMessageId: m.internetMessageId, fejl: besked(e) });
    }
  }

  private async modtagSvar(m: HentetMail): Promise<void> {
    const { lager, graph, log } = this.k;
    const ref = svarRef(m.input.subject)!;
    const id = await lager.venterPaaSvar(ref);
    if (id) {
      const svar = laesIndsatSvar(m.input.body);
      if (svar) {
        await lager.ret(id, { claude_svar: svar, status: "i_gang" });
        log({ handling: "claude_svar", internetMessageId: id });
      } else {
        await this.send(m.internetMessageId, "ulaeseligt_svar", async () => ({
          til: [this.mellemled()!],
          svarTil: graph.o.postkasse,
          emne: `Indsæt i Claude [${ref}]: svaret kunne ikke læses`,
          tekst: "Der var ikke et helt JSON-objekt i svaret, eller et felt manglede.\nKopiér hele Claudes svar fra { til }, og svar på denne mail med det.",
        }));
      }
    }
    await markerBehandlet(graph, m.internetMessageId);
  }

  private async behandl(m: HentetMail): Promise<void> {
    const { tenant, lager, reserve, eksempelMappe, log } = this.k;
    const id = m.internetMessageId;
    const r = await lager.hent(id, m.modtaget);

    let svar = r.claude_svar;
    let a = afgoer(m.input, tenant, svar);
    if (a.vej === "spoerg_claude") a = (await this.ukendtIMinuba(m)) ?? a;
    if (a.vej === "spoerg_claude") {
      const uafklaret = a;
      const manuel = (aarsag: string): Afgoerelse => ({ ...uafklaret, vej: "manuel", aarsager: [...uafklaret.aarsager, aarsag] });
      const mellemled = this.mellemled();
      if (reserve) {
        const s = await reserve.spoerg(m);
        if (s.status === "svar") {
          await lager.ret(id, { claude_svar: s.svar });
          svar = s.svar;
          a = afgoer(m.input, tenant, svar);
        } else a = manuel(s.aarsag);
      } else if (mellemled) {
        if (r.status === "venter_claude") return;
        const ref = r.claude_ref ?? randomBytes(4).toString("hex");
        await lager.ret(id, { claude_ref: ref, ...this.felter(a) });
        await this.send(id, "claude", async () => indsaetMail(m, ref, mellemled, this.k.graph.o.postkasse));
        await lager.ret(id, { status: "venter_claude", forsoeg: 0, sidste_fejl: null });
        log({ handling: "venter_claude", internetMessageId: id });
        return;
      } else a = manuel("Claude-reserven er slået fra");
    }
    // Kan ikke ske: med et svar fra Claude er der altid en afgørelse.
    if (a.vej === "spoerg_claude") throw new Error("Mailen blev ikke afgjort");
    const navn = a.vej !== "ny_kunde" ? null : svar ? soegenavn(svar) : a.kundeNavn;
    if (a.vej === "ny_kunde" && navn) {
      const o = await findKunde(this.k.minuba, tenant, await this.minubasKunder(), navn, oprindeligAfsender(m.input, tenant), a.udtraek?.adresse ?? null);
      if (o.status === "fundet") a = afgoer(m.input, tenant, svar, o.kunde);
      else a = { ...a, kundeNavn: navn, kandidater: o.kandidater };
      if (a.vej === "spoerg_claude") throw new Error("Mailen blev ikke afgjort");
    }
    // Kundelisten i Minuba kan være ændret, efter at kladden blev oprettet. Så må sagen ikke meldes som ny.
    if (!("kontrol" in a) && (r.ordre_id || r.opretter_siden)) throw new Error("Sagen er måske oprettet, men kunden kan ikke længere findes entydigt i Minuba");
    if (r.status === "venter_kunde" && a.vej === "ny_kunde" && svar === r.claude_svar) return;

    if (a.vej !== "regel" && eksempelMappe) await gemEksempel(eksempelMappe, m, a);
    await lager.ret(id, this.felter(a));
    if ("kontrol" in a) await this.opret(m, r, a);
    // Er kunden først ukendt i Minuba og senere ukendt efter Claudes svar, er det to forskellige beskeder.
    else await this.tilMenneske(m, a, a.vej === "ny_kunde" && !svar ? "ny_kunde_minuba" : a.vej);
  }

  private minubasKunder(): ReturnType<typeof hentKunder> {
    return (this.kunder ??= hentKunder(this.k.minuba));
  }

  /**
   * Før Claude spørges: er kunden ukendt for appen, og er ingen af Minubas kunder nævnt i mailen, får et menneske besked om en ny kunde i stedet
   * (Daniel, 23. december 2026). null, når Claude skal spørges.
   */
  private async ukendtIMinuba(m: HentetMail): Promise<TilMenneske | null> {
    const { tenant, minuba } = this.k;
    // En PDF uden tekst kan kun Claude læse, så her kan intet udelukkes.
    if (naevnerKendtKunde(m.input, tenant) || m.input.attachments.some((x) => x.contentType === "application/pdf" && !x.text)) return null;
    const tekst = alTekst(m.input);
    if (kunderITekst(await this.minubasKunder(), tekst, afsenderNavn(m.input, tenant), tenant).length) return null;
    const rens = erRens(tekst, tenant);
    if (rens === false) return { vej: "ikke_rens", aarsager: ["Ikke en rensesag"], udtraek: null };
    const aarsag = "Kunden er ikke på appens kundeliste, og ingen af kunderne i Minuba er nævnt i mailen";
    return rens
      ? { vej: "ny_kunde", aarsager: [aarsag], udtraek: null, kandidater: [] }
      : { vej: "manuel", aarsager: [aarsag, "Kan ikke afgøre, om det er en rense- eller spulesag"], udtraek: null };
  }

  private felter(a: Afgoerelse): Aendring {
    return { vej: a.vej, kunde: a.udtraek?.kundeNoegle ?? null, rekv_nr: a.udtraek?.rekvNr ?? null, aarsag: "aarsager" in a ? tilLog(a.aarsager) : null };
  }

  private async tilMenneske(m: HentetMail, a: TilMenneske, slags: string = a.vej): Promise<void> {
    const { tenant, lager, minuba, log } = this.k;
    const id = m.internetMessageId;
    await this.send(id, slags, async () => {
      const navne = a.vej === "ny_kunde" ? tenant.nyKundeTil : [tenant.manuelBehandlingTil];
      return manuelMail({ mail: m, afgoerelse: a, til: await Promise.all(navne.map((n) => brugerMail(minuba, tenant, n))) }, tenant);
    });
    const felter = this.felter(a);
    if (a.vej === "ny_kunde") await lager.ret(id, { ...felter, status: "venter_kunde", forsoeg: 0, sidste_fejl: null });
    else await lager.faerdig(id, felter);
    log({ handling: a.vej, internetMessageId: id, kunde: felter.kunde, rekvNr: felter.rekv_nr, aarsag: felter.aarsag ?? undefined });
  }

  private async opret(m: HentetMail, r: MailRaekke, a: Extract<Afgoerelse, { vej: "regel" | "claude" }>): Promise<void> {
    const { tenant, lager, minuba, log } = this.k;
    const id = m.internetMessageId;
    const sag = await this.opretIMinuba(m, r, a);
    const linje = { internetMessageId: id, kunde: a.udtraek.kundeNoegle, rekvNr: a.udtraek.rekvNr };
    const kundenavn = (a.fundetKunde ?? tenant.kunder.find((k) => k.noegle === a.udtraek.kundeNoegle)!).navn;
    if (sag.status === "toer") {
      await lager.faerdig(id);
      return log({ handling: `ville_oprette_${a.vej}`, ...linje });
    }
    if (sag.status === "dublet") {
      // I drift stopper appen uden besked. I test skal det kunne ses, at dubletkontrollen virker.
      if (lager.tilstand === "test")
        await this.send(id, "dublet", async () => ({
          til: [await brugerMail(minuba, tenant, tenant.manuelBehandlingTil)],
          emne: `Dublet: rekvisition ${a.udtraek.rekvNr} findes allerede som sag ${sag.ordrenr}`,
          tekst: `Der er ikke oprettet en ny sag, for rekvisitionen findes allerede i Minuba.\n${ordreLink(sag.ordreId)}\n\nKunde: ${kundenavn}\nI drift stopper appen her uden at sende besked.`,
        }));
      await this.ryd(m);
      await lager.faerdig(id, { vej: "dublet", ordrenr: sag.ordrenr, aarsag: `Dublet af ordre ${sag.ordrenr}` });
      return log({ handling: "dublet", ...linje, ordrenr: sag.ordrenr });
    }
    if (sag.status === "mulig_dublet") {
      const aarsag = `Rekvisitionen har intet nummer, og kunden har allerede ordre ${sag.ordrenr} på samme adresse i Minuba. Appen kan ikke afgøre, om det er den samme sag`;
      return this.tilMenneske(m, { vej: "manuel", aarsager: [aarsag], udtraek: a.udtraek });
    }
    await lager.ret(id, { ordre_id: sag.ordreId, ordrenr: sag.ordrenr });
    await this.send(sag.ordreId, "ny_sag", async () => {
      const mail = nySagMail({
        ordreId: sag.ordreId,
        ordrenr: sag.ordrenr,
        kundenavn,
        udtraek: a.udtraek,
        kontrol: a.kontrol,
        filer: m.filer,
        tildelt: [await brugerMail(minuba, tenant, tenant.tildeling.tildelt)],
        ansvarlig: await brugerMail(minuba, tenant, tenant.tildeling.ansvarlig),
        // Den, der holder kundelisten ved lige, skal også vide, at kunden mangler på den.
        kopi: a.fundetKunde ? await Promise.all(tenant.nyKundeTil.map((n) => brugerMail(minuba, tenant, n))) : [],
      });
      return sag.kontoretsSag ? { ...mail, tekst: `Kontoret har allerede oprettet rekvisitionen som sag ${sag.kontoretsSag}. I drift var appen stoppet her som dublet.\n\n${mail.tekst}` } : mail;
    });
    await this.ryd(m);
    await lager.faerdig(id);
    log({ handling: `oprettet_${a.vej}`, ...linje, ordrenr: sag.ordrenr });
  }

  /** Opretter sagen, eller tager den op, hvor en tidligere kørsel slap. */
  private async opretIMinuba(m: HentetMail, r: MailRaekke, a: Extract<Afgoerelse, { vej: "regel" | "claude" }>): Promise<SagResultat> {
    const { tenant, lager, minuba } = this.k;
    const id = m.internetMessageId;
    const input = { udtraek: a.udtraek, kontrol: a.kontrol, filer: rekvisition(m), kunde: a.fundetKunde, trodsKontoretsSag: this.fraTestAfsender(m) };
    if (r.ordre_id) return faerdiggoerSag(minuba, tenant, input, r.ordre_id);

    const maaskeOprettet = r.opretter_siden !== null;
    if (!maaskeOprettet) await lager.ret(id, { opretter_siden: new Date() });
    let sag: SagResultat;
    try {
      sag = await opretSag(minuba, tenant, input);
    } catch (e) {
      if (e instanceof HalvfaerdigSag) await lager.ret(id, { ordre_id: e.ordreId });
      // Et klart nej fra Minuba: der er ikke oprettet nogen sag.
      else if (e instanceof MinubaFejl && !e.uvist && !maaskeOprettet) await lager.ret(id, { opretter_siden: null });
      throw e;
    }
    // Kladden er vores egen fra et forsøg, hvor svaret fra Minuba ikke kom frem. Rekvisitionen mangler på den.
    if ((sag.status === "dublet" || sag.status === "mulig_dublet") && maaskeOprettet && sag.tilstand === "ORDER_DRAFT") return faerdiggoerSag(minuba, tenant, input, sag.ordreId);
    return sag;
  }

  /** Kopi til dem, der følger med i en modtagers mails (kopiTil i kundeopsætningen). */
  private async medKopi(mail: NyMail): Promise<NyMail> {
    const { tenant, minuba } = this.k;
    const modtagere = [...mail.til, ...(mail.cc ?? [])].map((a) => a.toLowerCase());
    const navne = Object.values(tenant.brugere).flatMap((b) => (b.kopiTil && b.mail && modtagere.includes(b.mail.toLowerCase()) ? [b.kopiTil] : []));
    return navne.length ? { ...mail, cc: [...(mail.cc ?? []), ...(await Promise.all(navne.map((n) => brugerMail(minuba, tenant, n))))] } : mail;
  }

  /** Sender højst én gang pr. nøgle og slags. Er det uvist, om mailen kom afsted, sendes den ikke igen. */
  private async send(noegle: string, slags: string, lav: () => Promise<NyMail>): Promise<void> {
    const { lager, graph } = this.k;
    if (!(await lager.reserverBesked(noegle, slags))) return;
    try {
      const mail = await this.medKopi(await lav());
      await sendMail(graph, lager.tilstand === "test" ? somTest(mail, slags) : mail);
    } catch (e) {
      const uvist = e instanceof GraphFejl && e.uvist;
      await lager.beskedStatus(noegle, slags, uvist ? "uvist" : null);
      if (!uvist) throw e;
      await this.meldFejl("uvis-besked", "Microsoft svarede ikke, da en besked blev sendt. Den er måske ikke kommet frem, og den sendes ikke igen.");
      return;
    }
    await lager.beskedStatus(noegle, slags, "sendt");
  }

  private noegle(e: unknown): string {
    const status = e && typeof e === "object" && "status" in e ? `:${e.status}` : "";
    return `${e instanceof Error ? e.name : "Fejl"}${status}`;
  }

  async meldFejl(noegle: string, tekst: string): Promise<void> {
    this.fejl++;
    const { tenant, lager, graph, minuba, log } = this.k;
    log({ handling: "driftsfejl", fejl: tekst });
    // I skygge sendes der ingen mails, så fejlen skal opdages på en anden måde.
    if (graph.o.tilstand === "laes") this.uset = true;
    if (!(await lager.nyFejl(noegle))) return;
    try {
      const til = await brugerMail(minuba, tenant, "daniel");
      await sendMail(graph, {
        til: [til],
        emne: "Fejl i sagsopretteren",
        tekst: `${tekst}\n\nVarer fejlen ved, får du højst én mail om den i døgnet. Rekvisitioner, der ikke er flyttet til Behandlet, skal i mellemtiden håndteres som før.`,
      });
    } catch (e) {
      // Næste kørsel skal prøve at melde den igen.
      this.uset = true;
      await lager.glemFejl(noegle);
      log({ handling: "fejl_ikke_meldt", fejl: `${tekst} (${besked(e)})` });
    }
  }
}

/**
 * Én kørsel: hent, afgør, opret og giv besked. Kan afbrydes når som helst og køres igen uden dobbeltsager.
 * Svaret er falsk, når der var en fejl, som ingen har fået en mail om.
 */
export async function koer(k: Koersel): Promise<boolean> {
  const d = new Dispatcher(k);
  try {
    await d.koer();
    return !d.uset;
  } catch (e) {
    k.log({ handling: "koersel_stoppet", fejl: besked(e) });
    // Er det Microsoft, der afviser login, kan mailen ikke sendes, og fejlen står kun i loggen.
    await d.meldFejl(e instanceof Error ? e.name : "Fejl", `Kørslen stoppede: ${besked(e)}`);
    throw e;
  }
}
