export function normalizeHost(host: string): string | undefined {
  const normalized = host.trim().toLowerCase().replace(/\.$/, '');
  return normalized === '' ? undefined : normalized;
}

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
