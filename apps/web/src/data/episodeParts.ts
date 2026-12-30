import { t } from '../i18n';
export interface EpisodePart {
  index: number;
  total: number;
  title: string;
}

interface Parsed { stem: string; index: number; total: number | null }

const BARE_FRACTION = /\s+(\d{1,2})\s*\/\s*(\d{1,2})\s*$/;
const SUFFIXES: RegExp[] = [
  /\s*[([]\s*(\d{1,2})\s*(?:\/\s*(\d{1,2}))?\s*[)\]]\s*$/,
  /[\s,:–—-]*\bpartie\s*(\d{1,2})(?:\s*(?:\/|sur)\s*(\d{1,2}))?\s*$/i,
  BARE_FRACTION,
];
const MAX_PARTS = 6;

function parse(name: string): Parsed | null {
  for (const re of SUFFIXES) {
    const m = re.exec(name);
    if (!m) continue;
    const stem = name.slice(0, m.index).trim();
    const index = Number(m[1]);
    const total = m[2] ? Number(m[2]) : null;
    if (re === BARE_FRACTION && total !== null && total > 3) return null;
    if (!stem || index < 1 || index > MAX_PARTS || (total !== null && (total < index || total > MAX_PARTS))) return null;
    return { stem, index, total };
  }
  return null;
}

const key = (stem: string): string => stem.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

export function episodeParts(list: readonly { season?: number; episode: number; name: string }[]): (EpisodePart | null)[] {
  const out: (EpisodePart | null)[] = list.map(() => null);
  const order = list.map((ep, i) => ({ ep, i })).sort((a, b) => (a.ep.season ?? 0) - (b.ep.season ?? 0) || a.ep.episode - b.ep.episode);
  const parsed = order.map(({ ep }) => parse(ep.name));
  for (let k = 0; k < order.length; k++) {
    const first = parsed[k];
    if (!first || first.index !== 1) continue;
    const run = [k];
    for (let j = k + 1; j < order.length; j++) {
      const p = parsed[j];
      const prev = order[j - 1]?.ep;
      const cur = order[j]?.ep;
      if (!p || !prev || !cur || p.index !== run.length + 1 || key(p.stem) !== key(first.stem) || (cur.season ?? 0) !== (prev.season ?? 0) || cur.episode !== prev.episode + 1) break;
      run.push(j);
    }
    const explicit = first.total;
    if (run.length < 2 && !(explicit && explicit >= 2)) continue;
    const total = Math.max(run.length, explicit ?? 0);
    run.forEach((j, n) => {
      const at = order[j];
      const part = parsed[j];
      if (at && part) out[at.i] = { index: n + 1, total, title: part.stem };
    });
    k += run.length - 1;
  }
  order.forEach(({ i }, k) => {
    const p = parsed[k];
    if (!out[i] && p && p.total && p.total >= 2) out[i] = { index: p.index, total: p.total, title: p.stem };
  });
  return out;
}

export const partLabel = (p: Pick<EpisodePart, 'index' | 'total'>): string => `${t('Partie {index}/', { index: p.index })}${p.total}`;
