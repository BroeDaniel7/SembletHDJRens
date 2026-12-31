import { execFile } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

const run = promisify(execFile);

/** PDF'ens tekstlag med pdftotext -layout (poppler). Kun første side: side 2 hos FAB er standardvilkår. */
export async function pdfTekst(bytes: Uint8Array, sider = 1): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "rekv-"));
  try {
    const fil = join(dir, "rekv.pdf");
    await writeFile(fil, bytes);
    const { stdout } = await run("pdftotext", ["-layout", "-enc", "UTF-8", "-l", String(sider), fil, "-"], { timeout: 20_000, maxBuffer: 5_000_000 });
    return stdout;
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/** Et billede læst to gange. Tal, der ikke er ens i de to læsninger, må ikke bruges. */
export interface OcrTekst {
  tekst: string;
  kontrol: string;
}

/**
 * Tekst fra et billede med lokal OCR (Tesseract). Den danske model læser æ, ø og å, og den engelske er bedst til mailadresser.
 * Den danske model, der følger med Ubuntu, læser "51" som "57" på Barfoeds skærmbilleder. Brug den fra tessdata_best (TESSDATA_DIR).
 */
export async function ocrTekst(bytes: Uint8Array): Promise<OcrTekst> {
  const dir = await mkdtemp(join(tmpdir(), "ocr-"));
  const modeller = process.env.TESSDATA_DIR?.trim();
  try {
    const fil = join(dir, "billede");
    await writeFile(fil, bytes);
    const laes = async (sprog: string) => {
      const { stdout } = await run("tesseract", [fil, "stdout", ...(modeller ? ["--tessdata-dir", modeller] : []), "-l", sprog, "--psm", "4"], {
        timeout: 60_000,
        maxBuffer: 5_000_000,
        // Uden grænsen kæmper to samtidige kørsler om de samme kerner og bliver mange gange langsommere.
        env: { ...process.env, OMP_THREAD_LIMIT: "1" },
      });
      return stdout.replace(/\r\n?/g, "\n");
    };
    const [tekst, kontrol] = await Promise.all([laes("dan"), laes("eng")]);
    return { tekst, kontrol };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/** Bredde og højde på en PNG eller JPEG, eller null, når de ikke kan læses. */
export function billedMaal(b: Uint8Array): { bredde: number; hoejde: number } | null {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  if (b.length >= 24 && v.getUint32(0) === 0x89504e47) return { bredde: v.getUint32(16), hoejde: v.getUint32(20) };
  if (b.length < 4 || v.getUint16(0) !== 0xffd8) return null;
  for (let i = 2; i + 9 <= b.length && b[i] === 0xff; i += 2 + v.getUint16(i + 2)) {
    const m = b[i + 1]!;
    // SOF-blokkene har målene. C4, C8 og CC er andre blokke i samme nummerserie.
    if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return { hoejde: v.getUint16(i + 5), bredde: v.getUint16(i + 7) };
  }
  return null;
}
