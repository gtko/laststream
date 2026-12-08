/**
 * Nom d'hôte normalisé pour les comparaisons : sans espaces, en minuscules, sans point final.
 * Renvoie undefined si rien ne reste.
 */
export function normalizeHost(host: string): string | undefined {
  const normalized = host.trim().toLowerCase().replace(/\.$/, '');
  return normalized === '' ? undefined : normalized;
}

/**
 * Nom d'hôte (hostname) d'une URL http(s), normalisé. Renvoie undefined pour une URL invalide,
 * un autre schéma (magnet:, data:…) ou une URL sans hôte. L'URL n'est jamais renvoyée ni journalisée ici.
 */
export function hostFromUrl(url: string): string | undefined {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return undefined;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return undefined;
  return normalizeHost(parsed.hostname);
}
