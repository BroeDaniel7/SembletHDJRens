import { createHash } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { ReserveMail } from "../claude/reserve.js";
import type { Afgoerelse } from "./afgoer.js";

/**
 * Gemmer en mail, som reglerne ikke klarede, så den kan blive til en ny regel og en ny test.
 * Mappen indeholder persondata og må aldrig ligge i git. Gemmes den samme mail igen, overskrives den.
 */
export async function gemEksempel(mappe: string, mail: ReserveMail, a: Exclude<Afgoerelse, { vej: "spoerg_claude" }>): Promise<string> {
  const id = createHash("sha256").update(mail.internetMessageId).digest("hex").slice(0, 16);
  const sti = join(mappe, id);
  await mkdir(sti, { recursive: true, mode: 0o700 });
  const gem = (navn: string, indhold: string | Uint8Array) => writeFile(join(sti, navn), indhold, { mode: 0o600 });
  await gem("mail.json", JSON.stringify(mail.input, null, 2));
  await gem("resultat.json", JSON.stringify(a, null, 2));
  // Filnavnet kommer udefra og må ikke kunne pege ud af mappen.
  for (const [i, f] of mail.filer.entries()) await gem(`${i + 1}-${f.navn.replace(/[^\wæøåÆØÅ.-]+/g, "_").slice(-80)}`, f.indhold);
  return sti;
}
