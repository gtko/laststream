const FICHE = /^#\/(movie|tv)\/(\d{1,9})(?:\/s(\d{1,3})e(\d{1,4}))?$/;

export function parseFicheHash(h: string | null | undefined) {
  const r = FICHE.exec(h || '');
  if (!r) return null;
  const out: { type: string; id: string; season?: number; episode?: number } = { type: r[1] as string, id: r[2] as string };
  if (r[1] === 'tv' && r[3] != null) {
    out.season = Number(r[3]);
    out.episode = Number(r[4]);
  }
  return out;
}

export function ficheHash(type: string | undefined, id: string | number | undefined, ep?: { season?: unknown; episode?: unknown } | null) {
  const base = '#/' + type + '/' + id;
  const s = ep && Number(ep.season);
  const e = ep && Number(ep.episode);
  return type === 'tv' && Number.isInteger(s) && Number.isInteger(e) && (s as number) >= 0 && (e as number) > 0 ? base + '/s' + s + 'e' + e : base;
}
