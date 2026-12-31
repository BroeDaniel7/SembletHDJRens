/**
 * Giver livstegn til en overvågning uden for serveren. Udebliver det, slår den alarm.
 * Det virker også, når serveren er nede, eller når Microsoft afviser login, så appen ikke selv kan sende mail.
 */
export async function meldLiv(url: string | undefined, log: (linje: object) => void, hent: typeof fetch = fetch): Promise<void> {
  if (!url?.trim()) return;
  try {
    const res = await hent(url.trim(), { signal: AbortSignal.timeout(10_000) });
    await res.body?.cancel();
    if (!res.ok) log({ handling: "livstegn_fejlede", status: res.status });
  } catch {
    // Adressen er hemmelig, så fejlteksten kommer ikke i loggen.
    log({ handling: "livstegn_fejlede" });
  }
}
