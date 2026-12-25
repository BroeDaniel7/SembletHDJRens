import { z } from "zod";

/** En mail, som den ser ud for læsereglerne. PDF'er er allerede lavet om til tekst (pdftotext -layout). */
export interface MailAttachment {
  filename: string;
  contentType: string;
  /** Tekstlaget fra PDF'en eller OCR-teksten fra et billede. */
  text?: string;
  /** Kun billeder: den samme tekst læst igen med en anden OCR-model, så tal kan kontrolleres. */
  kontrolTekst?: string;
}

export const erBillede = (a: MailAttachment): boolean => a.contentType.startsWith("image/");
/** Kan alt i mailen genfindes som tekst? OCR af et billede er for usikker til at modbevise noget. */
export const kanSoeges = (mail: MailInput): boolean => mail.attachments.every((a) => a.text && !erBillede(a));

export interface MailInput {
  from: string;
  subject: string;
  body: string;
  attachments: MailAttachment[];
  receivedAt?: string;
}

export const Adresse = z.object({
  gade: z.string(),
  nr: z.string(),
  etage: z.string().nullable(),
  postnr: z.string(),
  by: z.string(),
});
export type Adresse = z.infer<typeof Adresse>;

/** Udtræksskemaet (agent-viden afsnit 4). Samme skema bruges af reglerne og af Claude-reserven. */
export const Udtraek = z.object({
  format: z.enum(["AB", "FAB", "SAB", "BARFOED", "CLAUDE"]),
  kundeNoegle: z.string().nullable(),
  rekvNr: z.string().nullable(),
  rekvDato: z.string().nullable(),
  opgave: z.string().nullable(),
  adresse: Adresse.nullable(),
  adresseRaa: z.string().nullable(),
  lejer: z.string().nullable(),
  lejerTelefoner: z.array(z.string()),
  lejerMail: z.string().nullable(),
  lejemaal: z.string().nullable(),
  bestiltAf: z.string().nullable(),
  bestillerMail: z.string().nullable(),
  ean: z.string().nullable(),
  fakturaTil: z.string().nullable(),
  noter: z.array(z.string()),
});
export type Udtraek = z.infer<typeof Udtraek>;
