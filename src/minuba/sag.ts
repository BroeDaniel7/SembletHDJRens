import type { KontrolResultat } from "../mail/kontrol.js";
import type { Udtraek } from "../mail/types.js";
import type { Fil } from "../fil.js";
import type { Kunde, TenantConfig } from "../tenant.js";
import { findEllerOpretAdresse, helAdresse } from "./adresse.js";
import { erTestsag, findDublet, findMuligDublet, TEST_FORAN } from "./dublet.js";
import { MinubaFejl, type MinubaKlient } from "./klient.js";
import { MinubaFil, MinubaOrdre, sammeId } from "./typer.js";

/** Adressen på sagen i Minubas web-app. Id'et er ordrens id fra API'et, med små bogstaver som i web-appen. */
export const ordreLink = (ordreId: string): string => `https://app.minuba.dk/?op=orderdetails&glist=${encodeURIComponent(ordreId.toLowerCase())}`;

export interface SagInput {
  udtraek: Udtraek;
  kontrol: KontrolResultat;
  /** Rekvisitionen: original-PDF og billeder fra mailen. */
  filer: Fil[];
  /** Kunden, når den er fundet i Minuba og ikke er på kundelisten. */
  kunde?: Kunde;
  /** Kun i test: opret testsagen, selv om kontoret allerede har oprettet den rigtige sag. Så kan gamle rekvisitioner bruges til at prøve hele vejen. */
  trodsKontoretsSag?: boolean;
}

export type SagResultat =
  | { status: "oprettet"; ordreId: string; ordrenr: number; /** Kontorets sag, som i drift havde stoppet oprettelsen. */ kontoretsSag?: number }
  | { status: "dublet"; ordreId: string; ordrenr: number; tilstand: string }
  /** Rekvisitionen har intet nummer, og kunden har en ny ordre på samme adresse. Der er ikke oprettet noget. */
  | { status: "mulig_dublet"; ordreId: string; ordrenr: number; tilstand: string }
  | { status: "toer" };

/** Ordren er oprettet, men et senere trin fejlede. Fortsæt med faerdiggoerSag og samme ordreId, ikke med opretSag. */
export class HalvfaerdigSag extends Error {
  override name = "HalvfaerdigSag";
  constructor(
    readonly ordreId: string,
    besked: string,
    options?: ErrorOptions,
  ) {
    super(besked, options);
  }
}

export function beskrivelse(u: Udtraek, k: Pick<KontrolResultat, "noter" | "akut" | "opfoelgning">): string {
  const linjer: (string | null)[] = [
    k.akut ? "AKUT" : null,
    u.opgave,
    "",
    u.lejer ? `Lejer: ${u.lejer}` : null,
    u.lejerTelefoner.length ? `Lejers telefon: ${u.lejerTelefoner.join(", ")}` : null,
    u.lejerMail ? `Lejers mail: ${u.lejerMail}` : null,
    u.lejemaal ? `Lejemål: ${u.lejemaal}` : null,
    u.bestiltAf || u.bestillerMail ? `Bestilt af: ${[u.bestiltAf, u.bestillerMail].filter(Boolean).join(", ")}` : null,
    k.opfoelgning ? "Bemærk: det ligner en opfølgning på en tidligere sag" : null,
    ...k.noter.map((n) => `Bemærk: ${n}`),
  ];
  return linjer.filter((l) => l !== null).join("\n");
}

interface Plan {
  kunde: { minubaId: string; navn: string; kontaktAdresseId: string };
  felter: { name: string; clientId: string; orderTypeId: string; departmentId: string; reqno: string | null; theirref: string | null; description: string };
  ansvarligId: string;
  tildeltId: string;
}

/** Alt, der kan afgøres uden Minuba. Fejler her, før noget er oprettet. */
function planlaeg(klient: MinubaKlient, tenant: TenantConfig, { udtraek: u, kontrol: k, kunde: fundet }: SagInput) {
  if (!k.sikker) throw new Error("Sagen er ikke godkendt af kontrollerne og må ikke oprettes");
  const kunde = fundet ?? tenant.kunder.find((x) => x.noegle === u.kundeNoegle);
  const rekvNr = u.rekvNr?.trim() || null;
  const paaListen = tenant.kunder.some((x) => x.noegle === kunde?.noegle);
  // Kun en kunde uden for listen må mangle nummeret, for der kendes kundens nummermønster ikke.
  if (!kunde || !u.adresse || (paaListen && !rekvNr)) throw new Error("Kunde, rekvisitionsnummer eller adresse mangler");
  const test = klient.tilstand === "testkunde" || klient.tilstand === "test";
  const maal = klient.tilstand === "testkunde" ? tenant.testkunde : kunde;
  if (!maal.kontaktAdresseId) throw new Error(`${maal.navn} har ingen kontaktadresse i kundeopsætningen`);
  const bruger = (navn: string) => {
    const b = tenant.brugere[navn];
    if (!b) throw new Error(`Brugeren "${navn}" findes ikke i kundeopsætningen`);
    return b.minubaId;
  };
  const plan: Plan = {
    kunde: { minubaId: maal.minubaId, navn: maal.navn, kontaktAdresseId: maal.kontaktAdresseId },
    felter: {
      name: `${test ? TEST_FORAN : ""}${helAdresse(u.adresse)}`,
      clientId: maal.minubaId,
      orderTypeId: k.ordretype.id,
      departmentId: tenant.afdelingId,
      reqno: rekvNr,
      theirref: u.bestiltAf,
      description: beskrivelse(u, k),
    },
    ansvarligId: bruger(tenant.tildeling.ansvarlig),
    tildeltId: bruger(tenant.tildeling.tildelt),
  };
  return { plan, kunde, rekvNr, adresse: u.adresse };
}

/** Dubletkontrol, adresse, kladde, kontrol af felterne og vedhæftning. Godkender aldrig sagen. */
export async function opretSag(klient: MinubaKlient, tenant: TenantConfig, input: SagInput, nu: Date = new Date()): Promise<SagResultat> {
  const { plan, kunde, rekvNr, adresse: sted } = planlaeg(klient, tenant, input);
  // Et nummer uden cifre kan ikke sammenlignes, så det tæller som intet nummer.
  const medNummer = rekvNr !== null && /\d/.test(rekvNr);
  const dublet = medNummer ? await findDublet(klient, tenant, kunde, rekvNr, input.udtraek.rekvDato, nu) : await findMuligDublet(klient, plan.kunde.minubaId, sted, nu);
  const opretAlligevel = !!dublet && klient.tilstand === "test" && !!input.trodsKontoretsSag && !erTestsag(dublet);
  if (dublet && !opretAlligevel) return { status: medNummer ? "dublet" : "mulig_dublet", ordreId: dublet.id, ordrenr: dublet.orderNumber, tilstand: dublet.state };

  const adresse = await findEllerOpretAdresse(klient, plan.kunde, input.udtraek);
  const ordreId = await klient.opret("Order", {
    ...plan.felter,
    contactAddressId: plan.kunde.kontaktAdresseId,
    deliveryAddressId: adresse.id,
    responsibleId: plan.ansvarligId,
    userId: [plan.tildeltId],
  });
  if (klient.tilstand === "toer") {
    for (const fil of input.filer) await vedhaeft(klient, ordreId, fil);
    return { status: "toer" };
  }
  const sag = await faerdiggoer(klient, tenant, plan, ordreId, input.filer);
  return dublet && sag.status === "oprettet" ? { ...sag, kontoretsSag: dublet.orderNumber } : sag;
}

/** Tager en sag op igen efter HalvfaerdigSag: kontrollerer ordren og vedhæfter de filer, der mangler. */
export async function faerdiggoerSag(klient: MinubaKlient, tenant: TenantConfig, input: SagInput, ordreId: string): Promise<SagResultat> {
  if (klient.tilstand === "toer") throw new Error("En sag kan ikke gøres færdig i tør tilstand");
  return faerdiggoer(klient, tenant, planlaeg(klient, tenant, input).plan, ordreId, input.filer);
}

async function faerdiggoer(klient: MinubaKlient, tenant: TenantConfig, plan: Plan, ordreId: string, filer: Fil[]): Promise<SagResultat> {
  try {
    const [ordre] = await klient.hentAlle("Order", "orders", MinubaOrdre, { id: ordreId, include: "addresses,employees" });
    if (!ordre) throw new MinubaFejl("Ordren kan ikke læses tilbage fra Minuba");
    const afvigelser = findAfvigelser(ordre, plan, tenant);
    if (afvigelser.length) throw new MinubaFejl(`Ordre ${ordre.orderNumber} har forkerte felter i Minuba: ${afvigelser.join(", ")}`);

    for (const fil of await manglendeFiler(klient, ordreId, filer)) await vedhaeft(klient, ordreId, fil);
    const mangler = await manglendeFiler(klient, ordreId, filer);
    if (mangler.length) throw new MinubaFejl(`Ordre ${ordre.orderNumber} mangler ${mangler.length} af ${filer.length} vedhæftninger`);
    return { status: "oprettet", ordreId: ordre.id, ordrenr: ordre.orderNumber };
  } catch (e) {
    throw new HalvfaerdigSag(ordreId, e instanceof Error ? e.message : String(e), { cause: e });
  }
}

const vedhaeft = (klient: MinubaKlient, ordreId: string, fil: Fil) => klient.opret("File", { orderId: ordreId, name: fil.navn }, fil);

/** Navne på de felter, der ikke blev, som de skulle. Værdierne er ikke med, for de kan være lejerdata. */
function findAfvigelser(o: MinubaOrdre, plan: Plan, tenant: TenantConfig): string[] {
  const f = plan.felter;
  const tekst = (a: string | null | undefined, b: string | null) => (a ?? "").replace(/\s+/g, " ").trim() === (b ?? "").replace(/\s+/g, " ").trim();
  const ok: Record<string, boolean> = {
    tilstand: o.state === "ORDER_DRAFT",
    kunde: sammeId(o.clientId, f.clientId),
    overskrift: tekst(o.name, f.name),
    "rekv.nr.": tekst(o.reqno, f.reqno),
    "deres ref.": tekst(o.theirref, f.theirref),
    beskrivelse: tekst(o.description, f.description),
    ordretype: sammeId(o.orderTypeId, f.orderTypeId),
    afdeling: sammeId(o.departmentId, f.departmentId),
    prisgrundlag: o.priceBasis === tenant.prisgrundlag,
    // Minuba kan kopiere kontaktadressen til ordren, så id'et kan være et andet end det, der blev sendt.
    kontaktadresse: !!o.contactAddressId,
    arbejdsadresse: !!o.deliveryAddressId,
    ansvarlig: sammeId(o.responsibleId, plan.ansvarligId),
    tildelt: (o.resources ?? []).some((r) => sammeId(r.id, plan.tildeltId)),
  };
  return Object.keys(ok).filter((k) => !ok[k]);
}

/** Navn og størrelse skal passe. Minuba komprimerer billeder (set 25. december 2026), så af dem kræves kun, at filen ikke er tom. To filer med samme navn og størrelse kræver to filer i Minuba. */
async function manglendeFiler(klient: MinubaKlient, ordreId: string, filer: Fil[]): Promise<Fil[]> {
  if (!filer.length) return [];
  const iMinuba = await klient.hentAlle("File", "file", MinubaFil, { orderId: ordreId });
  return filer.filter((f) => {
    const passer = (size: number) => (f.contentType.startsWith("image/") ? size > 0 : size === f.indhold.byteLength);
    const i = iMinuba.findIndex((m) => m.name === f.navn && (m.size == null || passer(m.size)));
    if (i < 0) return true;
    iMinuba.splice(i, 1);
    return false;
  });
}
