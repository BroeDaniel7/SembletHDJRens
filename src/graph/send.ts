import type { Fil } from "../fil.js";
import { GraphFejl, type GraphKlient } from "./klient.js";

/** Microsoft tager højst ca. 4 MB pr. kald, og filerne fylder en tredjedel mere, når de sendes. */
const MAKS_BILAG = 2_900_000;

export interface NyMail {
  til: readonly string[];
  cc?: readonly string[];
  emne: string;
  tekst: string;
  filer?: readonly Fil[];
  /** Hvor et svar på mailen skal lande. Uden: hos afsenderen. */
  svarTil?: string;
  /** Kun til loggen. */
  ordrenr?: number;
}

const unikke = (adresser: readonly string[], ikke: readonly string[] = []) =>
  [...new Set(adresser.map((a) => a.trim().toLowerCase()))].filter((a) => a && !ikke.includes(a));

/**
 * Sender en mail fra den bruger, appen er logget ind som. Sendes aldrig igen automatisk.
 * Filer, der ikke er plads til, udelades, og det står nederst i mailen.
 */
export async function sendMail(g: GraphKlient, mail: NyMail): Promise<void> {
  const til = unikke(mail.til);
  const cc = unikke(mail.cc ?? [], til);
  if (!til.length) throw new Error("Mailen har ingen modtager");
  const fremmede = [...til, ...cc, ...unikke([mail.svarTil ?? ""])].filter((a) => !g.o.egneDomaener.some((d) => /^[^@\s]+@[^@\s]+$/.test(a) && a.endsWith(`@${d.toLowerCase()}`)));
  if (fremmede.length) throw new Error(`Der må ikke sendes mails til ${fremmede.join(", ")}`);

  const med: Fil[] = [];
  const udeladt: string[] = [];
  let bytes = 0;
  for (const f of mail.filer ?? []) {
    if (bytes + f.indhold.byteLength > MAKS_BILAG) udeladt.push(f.navn);
    else {
      med.push(f);
      bytes += f.indhold.byteLength;
    }
  }
  const tekst = udeladt.length ? `${mail.tekst}\n\nFor stor til at blive vedhæftet: ${udeladt.join(", ")}` : mail.tekst;
  const modtager = (address: string) => ({ emailAddress: { address } });

  const toer = g.o.tilstand === "laes";
  let fejl: string | null = null;
  try {
    if (toer) return;
    await g.kald("/me/sendMail", {
      metode: "POST",
      gentages: false,
      body: {
        message: {
          subject: mail.emne.replace(/\s+/g, " ").trim(),
          body: { contentType: "Text", content: tekst },
          toRecipients: til.map(modtager),
          ccRecipients: cc.map(modtager),
          ...(mail.svarTil ? { replyTo: [modtager(mail.svarTil)] } : {}),
          attachments: med.map((f) => ({
            "@odata.type": "#microsoft.graph.fileAttachment",
            name: f.navn,
            contentType: f.contentType,
            contentBytes: Buffer.from(f.indhold).toString("base64"),
          })),
        },
        saveToSentItems: true,
      },
    });
  } catch (e) {
    fejl = e instanceof GraphFejl ? e.message : "Ukendt fejl";
    throw e;
  } finally {
    g.o.log({ handling: "sendt", toer, modtagere: [...til, ...cc], ordrenr: mail.ordrenr, fejl });
  }
}
