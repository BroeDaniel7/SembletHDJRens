import type { Adresse } from "./types.js";

/** Første gruppe fra et regex, med mellemrum samlet. */
export function grab(rx: RegExp, text: string): string | null {
  const m = rx.exec(text);
  const v = m?.[1];
  return v == null ? null : v.replace(/[ \t]+/g, " ").trim();
}

export const digits = (s: string | null | undefined): string => (s ?? "").replace(/\D/g, "");

/** Den venstre spalte af en tekst fra pdftotext -layout (højre spalte skæres fra). */
export function leftColumn(block: string, width: number): string[] {
  return block
    .split("\n")
    .map((l) => l.slice(0, width).trim())
    .filter((l) => l.length > 0);
}

/** Danske telefonnumre: 8 cifre, evt. med bindestreg, mellemrum eller +45. Rækkefølgen bevares, dubletter fjernes. */
export function phones(text: string): string[] {
  const found: string[] = [];
  const rx = /(?:\+45[\s-]?)?(?<!\d)(\d{2}[\s-]?\d{2}[\s-]?\d{2}[\s-]?\d{2}|\d{4}-\d{4})(?!\d)/g;
  for (const m of text.matchAll(rx)) {
    const d = digits(m[1]);
    if (d.length === 8 && !found.includes(d)) found.push(d);
  }
  return found;
}

/** "Testvej 10, 1.th" + "5000 Odense C" -> adresse. Returnerer null, hvis gade, nummer eller postnummer mangler. */
export function parseAdresse(gadeLinje: string | null | undefined, postLinje: string | null | undefined): Adresse | null {
  if (!gadeLinje || !postLinje) return null;
  const g = /^(.+?)\s+(\d+[A-Za-zÆØÅæøå]?)(?:\s*[,.]?\s*(.+))?$/.exec(gadeLinje.trim());
  const p = /^(\d{4})\s+(.+)$/.exec(postLinje.trim());
  if (!g || !p) return null;
  const etage = g[3]?.trim() || null;
  return { gade: g[1]!.trim(), nr: g[2]!, etage, postnr: p[1]!, by: p[2]!.trim() };
}

/** "Hjortøvænge 98, 5700 Svendborg" -> adresse. */
export function parseAdresseEnLinje(linje: string | null | undefined): Adresse | null {
  if (!linje) return null;
  const m = /^(.*?),\s*(\d{4}\s+.+)$/.exec(linje.trim());
  return m ? parseAdresse(m[1], m[2]) : null;
}

const MAANEDER = ["januar", "februar", "marts", "april", "maj", "juni", "juli", "august", "september", "oktober", "november", "december"];

/** "26.11.26", "17-11-2026" eller "25. november 2026" -> "2026-11-26". */
export function isoDato(s: string | null | undefined): string | null {
  if (!s) return null;
  let m = /^(\d{1,2})[.-](\d{1,2})[.-](\d{2}|\d{4})$/.exec(s.trim());
  if (m) {
    const aar = m[3]!.length === 2 ? `20${m[3]}` : m[3]!;
    return `${aar}-${m[2]!.padStart(2, "0")}-${m[1]!.padStart(2, "0")}`;
  }
  m = /^(\d{1,2})\.\s*([a-zæøå]+)\s+(\d{4})$/i.exec(s.trim());
  if (m) {
    const md = MAANEDER.indexOf(m[2]!.toLowerCase()) + 1;
    if (md > 0) return `${m[3]}-${String(md).padStart(2, "0")}-${m[1]!.padStart(2, "0")}`;
  }
  return null;
}

/** Kodeord i mails gentages aldrig. */
export const udenKodeord = (tekst: string): string =>
  tekst
    .split("\n")
    .map((l) => (/kodeord|adgangskode|password|passwd/i.test(l) ? "[linje med kodeord er fjernet]" : l))
    .join("\n");

/** Afsenderens mailadresse uden navn: "Navn <a@b.dk>" -> "a@b.dk". */
export function mailAdresse(s: string): string {
  const m = /<([^>]+)>/.exec(s);
  return (m ? m[1]! : s).trim().toLowerCase();
}
