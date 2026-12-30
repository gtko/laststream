const HASH_RE = /^#\/foyer\/([A-Za-z0-9_-]{20,64})\/?$/;

export function foyerLink(base: string, token: string): string {
  return base.replace(/\/+$/, '') + '/#/foyer/' + encodeURIComponent(token);
}

export function parseFoyerToken(hash: string): string | null {
  const m = HASH_RE.exec(hash);
  return m?.[1] ?? null;
}
