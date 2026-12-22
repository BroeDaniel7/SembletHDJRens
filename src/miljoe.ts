export function kraevMiljoe(env: NodeJS.ProcessEnv, navn: string): string {
  const v = env[navn]?.trim();
  if (!v) throw new Error(`${navn} mangler i .env`);
  return v;
}
