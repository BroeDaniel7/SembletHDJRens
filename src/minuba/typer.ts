import { z } from "zod";

// Kun de felter, adapteren bruger. Minuba sender mange flere, og de ignoreres.
// Id'er kommer med skiftende store og små bogstaver, så sammenlign altid med sammeId().

const tekst = z.string().nullish();

export const MinubaAdresse = z.object({
  id: z.string(),
  addressType: tekst,
  streetAddress: tekst,
  streetAddress2: tekst,
  postCode: tekst,
  city: tekst,
  att: tekst,
  cellPhone: tekst,
  email: tekst,
  deleted: z.boolean().nullish(),
});
export type MinubaAdresse = z.infer<typeof MinubaAdresse>;

export const MinubaKunde = z.object({
  id: z.string(),
  name: tekst,
  clientNumber: z.union([z.string(), z.number()]).nullish(),
  lastUsedContactAddressId: tekst,
  deleted: z.boolean().nullish(),
});
export type MinubaKunde = z.infer<typeof MinubaKunde>;

export const MinubaOrdre = z.object({
  id: z.string(),
  orderNumber: z.number(),
  state: z.string(),
  clientId: z.string(),
  name: tekst,
  reqno: tekst,
  theirref: tekst,
  description: tekst,
  orderTypeId: tekst,
  departmentId: tekst,
  priceBasis: tekst,
  contactAddressId: tekst,
  deliveryAddressId: tekst,
  /** Kun med include=addresses. */
  deliveryAddress: MinubaAdresse.nullish(),
  /** Kun med include=employees. */
  responsibleId: tekst,
  /** De tildelte. Kun med include=employees. */
  resources: z.array(z.object({ id: z.string() })).nullish(),
});
export type MinubaOrdre = z.infer<typeof MinubaOrdre>;

export const MinubaFil = z.object({ id: z.string(), name: z.string(), size: z.number().nullish() });
export type MinubaFil = z.infer<typeof MinubaFil>;

export const MinubaBruger = z.object({ id: z.string(), name: tekst, email: tekst, deleted: z.boolean().nullish() });
export type MinubaBruger = z.infer<typeof MinubaBruger>;

export const sammeId = (a: string | null | undefined, b: string | null | undefined): boolean =>
  !!a && !!b && a.toLowerCase() === b.toLowerCase();
