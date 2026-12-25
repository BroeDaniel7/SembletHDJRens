import type { ClaudeSvar } from "../claude/svar.js";
import type { Adresse } from "../mail/types.js";
import { mailAdresse } from "../mail/text.js";
import type { Kunde, TenantConfig } from "../tenant.js";
import { adresseNoegle, gadelinje } from "./adresse.js";
import { sammeSted } from "./dublet.js";
import type { MinubaKlient } from "./klient.js";
import { MinubaAdresse, MinubaKunde, sammeId } from "./typer.js";

export type KundeOpslag =
  | { status: "fundet"; kunde: Kunde }
  /** Ingen eller flere mulige. Navnene er et forslag til den, der afgør det. */
  | { status: "usikker"; kandidater: string[] };

const SELSKABSFORM = new Set(["a/s", "as", "aps", "i/s", "p/s", "k/s", "ivs", "amba", "fmba", "smba"]);
const ORGANISATION = /forening|selskab|kommune|region|ejendom|administration|kollegi|fonden|institution|skole|kirke|afdeling|group|gruppen/i;
/** Domæner, som alle kan have en adresse på. De siger intet om, hvem kunden er. */
const PRIVATE_DOMAENER = new Set([
  "gmail.com", "googlemail.com", "hotmail.com", "hotmail.dk", "outlook.com", "outlook.dk", "live.dk", "live.com", "msn.com", "yahoo.com", "yahoo.dk",
  "icloud.com", "me.com", "mail.dk", "mail.tele.dk", "tdcadsl.dk", "stofanet.dk", "jubii.dk", "ofir.dk", "youmail.dk", "webspeed.dk", "privat.dk", "proton.me",
]);
/** Ord, der ikke alene siger, hvilken kunde det er. */
const ALMENE = /^(?:(?:ejer|andelsbolig|andels|bolig|grund|grundejer|haveforening|hus|ejendoms|vand|vej)?(?:forening|foreningen|selskab|selskabet)|ejendommen|ejendomme|administration|administrationen|kommune|kollegiet|kollegium|institution|skole|skolen|kirke|kirken|afdeling|afd|group|gruppen|odense|fyn|danmark|v|og|af|i|på|the)$/;
const MAKS_KANDIDATER = 5;

const ord = (navn: string) => navn.toLowerCase().replace(/\./g, "").split(/[\s,]+/).filter(Boolean);
/** "KB BYG A/S" og "KB Byg" bliver ens. */
export const normNavn = (navn: string): string =>
  ord(navn).filter((o) => !SELSKABSFORM.has(o)).join("").replace(/[^a-zæøåéüö0-9]/g, "");

const domaene = (adresse: string) => adresse.split("@")[1] ?? "";
const erOrganisation = (navn: string) => ORGANISATION.test(navn) || ord(navn).some((o) => SELSKABSFORM.has(o));

/** Alle kunder. GET Client ignorerer filtre på navn og mail (testet 23. december 2026), så listen hentes og gennemsøges her. */
export const hentKunder = (klient: MinubaKlient): Promise<MinubaKunde[]> => klient.hentAlle("Client", "clients", MinubaKunde);

/** Ordene i en tekst uden tegnsætning og selskabsformer, så et navn kan findes som hele ord i træk. */
const ordraekke = (s: string) => {
  const o = s.toLowerCase().replace(/(?<![a-zæøå])(?:a\/s|i\/s|p\/s|k\/s)(?![a-zæøå])/g, " ").replace(/\./g, "").split(/[^a-zæøåéüö0-9]+/);
  return o.filter((x) => x && !SELSKABSFORM.has(x));
};

/**
 * Kunder i Minuba, som er nævnt i mailen. Afgør kun, om Claude skal spørges: findes ingen, er kunden ny (Daniel, 23. december 2026).
 * Foreninger, firmaer og lignende tæller overalt i teksten. Andre navne kan være lejere og tæller kun som afsender eller alene på en linje.
 */
export function kunderITekst(alle: MinubaKunde[], tekst: string, afsenderNavn: string | null, tenant: TenantConfig): MinubaKunde[] {
  const hel = ` ${ordraekke(tekst).join(" ")} `;
  const alene = new Set([...tekst.split("\n"), afsenderNavn ?? ""].map((l) => ordraekke(l).join(" ")));
  const egne = [tenant.navn, tenant.testkunde.navn].map(normNavn);
  return alle.filter((k) => {
    const navn = k.name ?? "";
    const o = ordraekke(navn);
    const n = o.join(" ");
    // HDJ står selv på alle rekvisitioner.
    if (k.deleted || n.length < 3 || o.every((x) => ALMENE.test(x) || /^\d+$/.test(x)) || egne.includes(normNavn(navn)) || o[0] === "hdj") return false;
    return alene.has(n) || (o.length > 1 && erOrganisation(navn) && hel.includes(` ${n} `));
  });
}

/** Navnet at søge på. Skal fakturaen stiles til en anden end den, der har bestilt, er det fakturamodtageren. */
export function soegenavn({ fakturaTil, kundeNavn }: Pick<ClaudeSvar, "fakturaTil" | "kundeNavn">): string | null {
  if (!fakturaTil || !kundeNavn) return kundeNavn ?? fakturaTil;
  const [f, k] = [normNavn(fakturaTil), normNavn(kundeNavn)];
  return f.includes(k) || k.includes(f) ? kundeNavn : fakturaTil;
}

/**
 * Finder en kunde, som koden ikke kunne genkende, ud fra navnet på rekvisitionen.
 * Kun ét entydigt match bruges. Et personnavn fra en privat mailadresse er ikke nok, for to personer kan hedde det samme:
 * der skal kundens mailadresse eller adresse i Minuba også passe.
 */
export async function findKunde(klient: MinubaKlient, tenant: TenantConfig, alle: MinubaKunde[], navn: string, afsender: string, sted: Adresse | null): Promise<KundeOpslag> {
  const n = normNavn(navn);
  if (n.length < 3) return { status: "usikker", kandidater: [] };
  const kunder = alle.filter((k) => !k.deleted);
  const ens = kunder.filter((k) => normNavn(k.name ?? "") === n);

  // Findes kunden flere gange i Minuba, gælder den, der er på appens liste.
  const paaListen = tenant.kunder.filter((k) => ens.some((e) => sammeId(e.id, k.minubaId)));
  if (paaListen.length === 1) return { status: "fundet", kunde: paaListen[0]! };

  const fra = mailAdresse(afsender);
  const privat = PRIVATE_DOMAENER.has(domaene(fra));
  const stedNoegle = sted && adresseNoegle(gadelinje(sted), sted.postnr);
  let valgt = ens.length === 1 && (!privat || erOrganisation(ens[0]!.name ?? "")) ? ens[0]! : null;
  if (!valgt && ens.length && ens.length <= 10) {
    const passer: MinubaKunde[] = [];
    for (const k of ens) {
      if (!k.lastUsedContactAddressId) continue;
      const [a] = await klient.hentAlle("Address", "addresses", MinubaAdresse, { id: k.lastUsedContactAddressId });
      const mail = a?.email ? mailAdresse(a.email) : "";
      const boer = a && sammeSted(stedNoegle, adresseNoegle([a.streetAddress, a.streetAddress2].filter(Boolean).join(" "), a.postCode ?? ""));
      if (boer || (mail && (mail === fra || (!privat && domaene(mail) === domaene(fra))))) passer.push(k);
    }
    if (passer.length === 1) valgt = passer[0]!;
  }
  if (valgt?.lastUsedContactAddressId) {
    return {
      status: "fundet",
      kunde: {
        noegle: `minuba:${valgt.clientNumber ?? valgt.id}`,
        navn: valgt.name!.trim(),
        minubaId: valgt.id,
        kontaktAdresseId: valgt.lastUsedContactAddressId,
        afsendere: [],
        kendetegn: [],
        format: null,
        rekvMoenster: "",
      },
    };
  }
  const lignende = ens.length || n.length < 5 ? ens : kunder.filter((k) => (normNavn(k.name ?? "").length >= 5) && (normNavn(k.name!).includes(n) || n.includes(normNavn(k.name!))));
  return { status: "usikker", kandidater: lignende.slice(0, MAKS_KANDIDATER).map((k) => `${k.name!.trim()}${k.clientNumber ? ` (kundenr. ${k.clientNumber})` : ""}`) };
}
