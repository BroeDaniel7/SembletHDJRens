import { z } from "zod";
import type { Fil } from "../fil.js";
import { billedMaal, ocrTekst, pdfTekst } from "../mail/pdf.js";
import type { MailAttachment, MailInput } from "../mail/types.js";
import { GraphFejl, type GraphKlient } from "./klient.js";

export const BEHANDLET = "Behandlet";
/** Mindre billeder inde i mailteksten er logoer og ikoner fra signaturen, ikke skærmbilleder. */
const MINDSTE_INDLEJREDE_BILLEDE = 20_000;
/** Logoer og reklamer i signaturer kan fylde mange KB, men er lave. Et skærmbillede er højere. */
const MINDSTE_SIDE = 250;

const Mappe = z.object({ id: z.string(), displayName: z.string() });
const Besked = z.object({
  id: z.string(),
  internetMessageId: z.string(),
  subject: z.string().nullish(),
  receivedDateTime: z.string(),
  isRead: z.boolean(),
  from: z.object({ emailAddress: z.object({ name: z.string().nullish(), address: z.string().nullish() }) }).nullish(),
  body: z.object({ content: z.string() }).nullish(),
});
const Placering = z.object({ id: z.string(), parentFolderId: z.string(), isRead: z.boolean() });
const Vedhaeftning = z.object({
  "@odata.type": z.string(),
  id: z.string(),
  name: z.string().nullish(),
  contentType: z.string().nullish(),
  size: z.number(),
  isInline: z.boolean().nullish(),
});

export interface HentetMail {
  /** Nøglen for "behandles kun én gang". Graph-id'et skifter, når mailen flyttes. */
  internetMessageId: string;
  modtaget: string;
  laest: boolean;
  /** Det, læsereglerne får: tekst, PDF'ernes tekstlag og OCR af billederne. */
  input: MailInput;
  /** PDF'er og billeder, der skal vedhæftes sagen. */
  filer: Fil[];
  /** Vedhæftninger, der ikke kunne bruges, fx en mail i mailen eller et link til OneDrive. */
  udeladt: string[];
}

/** Mapper i roden af postkassen. Under Slettet post ligger en anden "Behandlet", som ikke er med her. */
async function rodmappe(g: GraphKlient, navn: string): Promise<string> {
  const mapper = (await g.alle(`${g.postkasse}/mailFolders?$top=100&$select=id,displayName`, Mappe)).filter((m) => m.displayName === navn);
  if (mapper.length !== 1) throw new GraphFejl(`Fandt ${mapper.length} mapper med navnet ${navn} i roden af postkassen`);
  return mapper[0]!.id;
}

const erPdf = (f: Fil) => f.contentType === "application/pdf";

/** Nogle systemer sender PDF'er som application/octet-stream. Indholdet afgør det. */
function filtype(contentType: string, indhold: Uint8Array): string {
  if (Buffer.from(indhold.subarray(0, 1024)).includes("%PDF-")) return "application/pdf";
  return contentType.split(";")[0]!.trim().toLowerCase();
}

async function hentFiler(g: GraphKlient, id: string): Promise<Pick<HentetMail, "filer" | "udeladt">> {
  const sti = `${g.postkasse}/messages/${encodeURIComponent(id)}/attachments`;
  // hasAttachments på mailen er falsk, når den kun har indlejrede billeder, så listen hentes altid.
  const liste = await g.alle(`${sti}?$select=id,name,contentType,size,isInline`, Vedhaeftning);
  const filer: Fil[] = [];
  const udeladt: string[] = [];
  for (const v of liste) {
    const navn = v.name?.trim() || "vedhæftning";
    if (v["@odata.type"] !== "#microsoft.graph.fileAttachment") {
      udeladt.push(navn);
      continue;
    }
    if (v.isInline && v.size < MINDSTE_INDLEJREDE_BILLEDE && v.contentType?.startsWith("image/")) continue;
    const indhold = await g.bytes(`${sti}/${encodeURIComponent(v.id)}/$value`);
    const maal = v.isInline ? billedMaal(indhold) : null;
    if (maal && Math.min(maal.bredde, maal.hoejde) < MINDSTE_SIDE) continue;
    const fil = { navn, contentType: filtype(v.contentType ?? "application/octet-stream", indhold), indhold };
    if (erPdf(fil) || fil.contentType.startsWith("image/")) filer.push(fil);
    else udeladt.push(navn);
  }
  return { filer, udeladt };
}

/** PDF'ens tekst, eller undefined, når filen er ødelagt eller låst. Så går mailen til reserven eller manuel behandling. */
async function laesPdf(fil: Fil, laes: typeof pdfTekst): Promise<string | undefined> {
  try {
    const tekst = await laes(fil.indhold);
    return tekst.trim() ? tekst : undefined;
  } catch (e) {
    // Mangler programmet på maskinen, er det en driftsfejl, der ikke må ligne en dårlig PDF.
    if ((e as NodeJS.ErrnoException).code === "ENOENT") throw new Error("pdftotext er ikke installeret (poppler-utils)", { cause: e });
    return undefined;
  }
}

/** Billedets tekst, eller ingen, når det ikke kan læses. */
async function laesBillede(fil: Fil, laes: typeof ocrTekst): Promise<Pick<MailAttachment, "text" | "kontrolTekst">> {
  try {
    const { tekst, kontrol } = await laes(fil.indhold);
    return tekst.trim() ? { text: tekst, kontrolTekst: kontrol } : {};
  } catch (e) {
    const { code, stderr } = e as { code?: unknown; stderr?: unknown };
    if (code === "ENOENT") throw new Error("tesseract er ikke installeret", { cause: e });
    if (/traineddata|couldn't load any languages/i.test(String(stderr))) throw new Error("Tesseract mangler sproget dan eller eng (se TESSDATA_DIR)", { cause: e });
    return {};
  }
}

export interface HentValg {
  /** Navnet på en mappe i roden. Uden: indbakken. */
  mappe?: string;
  /** Kun mails modtaget fra og med dette tidspunkt. */
  siden?: Date;
  /** Spring mails over, der allerede er behandlet, før vedhæftningerne hentes. */
  springOver?: (internetMessageId: string) => boolean | Promise<boolean>;
  pdfTekst?: typeof pdfTekst;
  ocrTekst?: typeof ocrTekst;
}

/**
 * Mails i indbakken, ældste først. Læste mails er med, for et menneske kan have åbnet mailen, før appen så den.
 * Mailene kommer én ad gangen, så en fejl i den ene ikke spærrer for dem, der allerede er hentet.
 */
export async function* hentMails(g: GraphKlient, valg: HentValg = {}): AsyncGenerator<HentetMail> {
  const mappe = valg.mappe ? await rodmappe(g, valg.mappe) : "inbox";
  const p = new URLSearchParams({
    $top: "25",
    $select: "id,internetMessageId,subject,from,receivedDateTime,isRead,body",
    $orderby: "receivedDateTime asc",
  });
  if (valg.siden) p.set("$filter", `receivedDateTime ge ${valg.siden.toISOString()}`);
  const beskeder = await g.alle(`${g.postkasse}/mailFolders/${encodeURIComponent(mappe)}/messages?${p}`, Besked, { Prefer: 'outlook.body-content-type="text"' });
  for (const b of beskeder) {
    if (await valg.springOver?.(b.internetMessageId)) continue;
    const { filer, udeladt } = await hentFiler(g, b.id);
    const attachments: MailAttachment[] = [];
    for (const f of filer) {
      const tekst = erPdf(f) ? { text: await laesPdf(f, valg.pdfTekst ?? pdfTekst) } : await laesBillede(f, valg.ocrTekst ?? ocrTekst);
      attachments.push({ filename: f.navn, contentType: f.contentType, ...tekst });
    }
    const fra = b.from?.emailAddress;
    yield {
      internetMessageId: b.internetMessageId,
      modtaget: b.receivedDateTime,
      laest: b.isRead,
      input: {
        from: fra?.name ? `${fra.name} <${fra.address ?? ""}>` : (fra?.address ?? ""),
        subject: b.subject ?? "",
        body: (b.body?.content ?? "").replace(/\r\n?/g, "\n").replace(/\u00a0/g, " "),
        attachments,
        receivedAt: b.receivedDateTime,
      },
      filer,
      udeladt,
    };
  }
}

/**
 * Markerer mailen som læst og flytter den til Behandlet. Kan gentages: er den allerede flyttet, sker der ikke noget.
 * Mailen slås op på internetMessageId, for Graph-id'et kan være skiftet siden den blev hentet.
 */
export async function markerBehandlet(g: GraphKlient, internetMessageId: string): Promise<void> {
  const toer = g.o.tilstand === "laes";
  const p = new URLSearchParams({ $filter: `internetMessageId eq '${internetMessageId.replace(/'/g, "''")}'`, $select: "id,parentFolderId,isRead" });
  const kopier = await g.alle(`${g.postkasse}/messages?${p}`, Placering);
  const [behandlet, indbakke] = [await rodmappe(g, BEHANDLET), (await g.json(`${g.postkasse}/mailFolders/inbox?$select=id`, z.object({ id: z.string() }))).id];
  const iIndbakken = kopier.filter((k) => k.parentFolderId === indbakke);
  if (!iIndbakken.length) {
    if (kopier.some((k) => k.parentFolderId === behandlet)) return;
    throw new GraphFejl("Mailen er hverken i indbakken eller i Behandlet");
  }
  const udfoer = async (handling: "laest" | "flyttet", kald: () => Promise<unknown>) => {
    let fejl: string | null = null;
    try {
      if (!toer) await kald();
    } catch (e) {
      fejl = e instanceof Error ? e.message : String(e);
      throw e;
    } finally {
      g.o.log({ handling, toer, internetMessageId, fejl });
    }
  };
  for (const m of iIndbakken) {
    const sti = `${g.postkasse}/messages/${encodeURIComponent(m.id)}`;
    if (!m.isRead) await udfoer("laest", () => g.kald(sti, { metode: "PATCH", body: { isRead: true }, gentages: true }));
    await udfoer("flyttet", () => g.kald(`${sti}/move`, { metode: "POST", body: { destinationId: behandlet }, gentages: false }));
  }
}
