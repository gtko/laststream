import { isKidProfile } from './auth';
import { keepVisible } from './homeFilters';
import { postLt } from './lt';
import { toPickTitle, type PickFilters, type PickTitle } from './pick';
import { userStore } from './userStore';
import { getLocale } from '../i18n';

const MAX_QUERY = 200;
const AI_WAIT_MS = 9000;
const RECENT_YEARS = 8;

const MOOD_TEXT: Record<string, string> = {
  leger: 'drôles et légers, feel good',
  frissons: 'qui font peur ou tiennent en haleine',
  pleurer: 'bouleversants, qui font pleurer, très bien notés',
  famille: 'à voir en famille, pour tous les âges',
  adrenaline: 'd’action, rythmés, spectaculaires',
  evasion: 'd’évasion : science-fiction ou fantastique',
  enigme: 'à énigme : enquête, mystère, twist',
};

const LENGTH_TEXT: Record<string, string> = {
  court: 'de moins d’1 h 30',
  moyen: 'de moins de 2 h',
  long: 'longs, une grande soirée',
};

export function likedTitles(media: 'movie' | 'tv', max = 3): string[] {
  const out: string[] = [];
  const add = (e: { type: string; title?: string }): void => {
    const name = (e.title ?? '').trim();
    if (e.type === media && name && !out.includes(name)) out.push(name);
  };
  userStore.getRatings().filter((r) => r.rating >= 4).forEach(add);
  userStore.continueWatching(10).forEach(add);
  userStore.getLibrary().sort((a, b) => b.addedAt - a.addedAt).forEach(add);
  return out.slice(0, max);
}

export function aiQuery(f: PickFilters, liked: readonly string[], now: Date): string {
  const since = now.getFullYear() - RECENT_YEARS;
  const kind = f.media === 'tv' ? 'Séries récentes (sorties depuis ' + since + ')' : 'Films récents (sortis depuis ' + since + ')';
  const mood = (f.mood && MOOD_TEXT[f.mood]) || 'très bien notés, variés';
  const len = f.media === 'movie' && f.length ? ' ' + (LENGTH_TEXT[f.length] ?? '') : '';
  const base = (kind + ' ' + mood + len).trimEnd();
  for (let n = liked.length; n > 0; n--) {
    const q = base + ', dans l’esprit de ' + liked.slice(0, n).join(', ');
    if (q.length <= MAX_QUERY) return q;
  }
  return base.slice(0, MAX_QUERY);
}

const languageOf = (): string => (/^[a-z]{2,3}(-[A-Z]{2})?$/.test(getLocale()) ? getLocale() : 'en');

export async function aiDeck(f: PickFilters, now: Date, ask = postLt): Promise<Array<PickTitle & { ai: true }>> {
  if (isKidProfile()) return [];
  const query = aiQuery(f, likedTitles(f.media), now);
  const timeout = new Promise<null>((resolve) => { setTimeout(() => resolve(null), AI_WAIT_MS); });
  try {
    const json = await Promise.race([ask<{ items?: unknown[] }>('describe', { query, language: languageOf() }, { timeoutMs: 25_000 }), timeout]);
    const out: Array<PickTitle & { ai: true }> = [];
    for (const raw of json?.items ?? []) {
      const it = toPickTitle(raw, f.media);
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      if (it && it.posterPath && (raw as any)?.media_type === f.media && !out.some((x) => x.key === it.key)) out.push({ ...it, ai: true });
    }
    return keepVisible(out);
  } catch (_) {
    return [];
  }
}

export function recentFirst(list: readonly PickTitle[], now: Date): PickTitle[] {
  const from = now.getFullYear() - RECENT_YEARS;
  const recent = (x: PickTitle): boolean => Number(x.year) >= from;
  return [...list.filter(recent), ...list.filter((x) => !recent(x))];
}

export function mergeDecks(ai: readonly PickTitle[], tmdbDeck: readonly PickTitle[], now: Date): PickTitle[] {
  const seen = new Set(ai.map((x) => x.key));
  return [...ai, ...recentFirst(tmdbDeck, now).filter((x) => !seen.has(x.key))];
}
