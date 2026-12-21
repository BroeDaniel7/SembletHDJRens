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

/** Tekst fra et billede med lokal OCR (Tesseract, dansk). Bruges til skærmbilleder, fx fra Barfoed. Ikke testet på rigtige billeder endnu. */
export async function ocrTekst(bytes: Uint8Array): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "ocr-"));
  try {
    const fil = join(dir, "billede");
    await writeFile(fil, bytes);
    const { stdout } = await run("tesseract", [fil, "stdout", "-l", "dan", "--psm", "6"], { timeout: 60_000, maxBuffer: 5_000_000 });
    return stdout;
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
