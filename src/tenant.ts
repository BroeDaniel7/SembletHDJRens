import { readFileSync } from "node:fs";
import { z } from "zod";

const Kunde = z.object({
  noegle: z.string(),
  navn: z.string(),
  minubaId: z.string(),
  kontaktAdresseId: z.string().optional(),
  /** Kun en hjælp, når rekvisitionen ikke selv viser, hvem kunden er. */
  afsendere: z.array(z.string()),
  /** Navne og domæner, som viser i rekvisitionen, at den er fra kunden. */
  kendetegn: z.array(z.string()),
  fakturaTilIndeholder: z.string().optional(),
  format: z.enum(["AB", "FAB", "SAB", "BARFOED"]).nullable(),
  rekvMoenster: z.string(),
});

const Ordretype = z.object({ navn: z.string(), id: z.string(), ord: z.array(z.string()) });

const Bruger = z.object({
  minubaId: z.string(),
  mail: z.string().optional(),
  /** Brugeren her får kopi af alle mails, appen sender til denne bruger. Kræver en fast mail. */
  kopiTil: z.string().optional(),
});

export const TenantConfig = z.object({
  tenant: z.string(),
  navn: z.string(),
  egneDomaener: z.array(z.string()),
  afdelingId: z.string(),
  prisgrundlag: z.string(),
  kunder: z.array(Kunde),
  ordretyper: z.array(Ordretype),
  standardOrdretype: z.string(),
  rensOrd: z.array(z.string()),
  ikkeRensOrd: z.array(z.string()),
  brugere: z.record(z.string(), Bruger),
  tildeling: z.object({ ansvarlig: z.string(), tildelt: z.string() }),
  manuelBehandlingTil: z.string(),
  /** Afbryderen til Claude-reserven. Uden API-nøgle er den også slået fra. */
  claudeReserve: z.boolean(),
  /** Uden API-nøgle sendes spørgsmålet til denne bruger på mail, som sætter det ind i Claude og svarer på mailen. Kun til test. */
  claudeViaMail: z.string().optional(),
  /** Brugere, der godkender en ny kunde. */
  nyKundeTil: z.array(z.string()).min(1),
  /** I testtilstand behandles kun mails, disse adresser har sendt eller videresendt. */
  testAfsendere: z.array(z.string()),
  /** Andre adresser end egne domæner, der må videresende for en kunde. Sættes kun i testtilstand (TEST_AFSENDERE), for en afsender kan forfalskes. */
  videresendere: z.array(z.string()).default([]),
  testkunde: z.object({ navn: z.string(), minubaId: z.string(), kontaktAdresseId: z.string() }),
});
export type TenantConfig = z.infer<typeof TenantConfig>;
export type Kunde = z.infer<typeof Kunde>;

/** Det kundespecifikke er data: én JSON-fil pr. kunde af platformen. */
export function loadTenant(path: string): TenantConfig {
  return TenantConfig.parse(JSON.parse(readFileSync(path, "utf8")));
}
