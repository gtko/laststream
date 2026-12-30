import { httpFetch } from '../data/network';
import type { CastPerson } from '../faces/match';
import type { CharRef, CharResult, CharOptions } from '../faces/characters';
import type { TitleInfo } from '../faces/charRefs';
import type { PlayerSession } from './sessionTypes';

interface TmdbTitle {
  title?: string; name?: string; original_title?: string; original_name?: string; original_language?: string;
  production_companies?: Array<{ name: string }>; networks?: Array<{ name: string }>; origin_country?: string[];
}
type Tmdb = (path: string, params: Record<string, string>) => Promise<TmdbTitle | null>;
type StillsOf = (person: CastPerson) => Promise<string[]>;

const titleOf = (p: PlayerSession) => p.model || p.whoModel || null;

async function titleInfo(p: PlayerSession, animated: boolean, tmdb: Tmdb): Promise<TitleInfo> {
  const req = p.req;
  const m = titleOf(p) || ({} as Partial<NonNullable<PlayerSession['model']>>);
  const en = await tmdb(req.type + '/' + req.id, { language: 'en-US' }).catch(() => null);
  return {
    key: req.type + ':' + req.id,
    english: (en && (en.title || en.name)) || m.original || m.name || '',
    original: m.original || (en && (en.original_title || en.original_name)) || '',
    companies: [...(m.companies || []), ...(m.networks || []), ...((en && en.production_companies) || []).map((c) => c.name), ...((en && en.networks) || []).map((c) => c.name)],
    animated,
    anime: animated && ((m.origLangCode || (en && en.original_language)) === 'ja' || [...(m.originCountry || []), ...((en && en.origin_country) || [])].includes('JP')),
  };
}

const storage = () => { try { return window.localStorage; } catch (_) { return null; } };

const fetchJson = (url: string, init?: RequestInit): Promise<unknown> => httpFetch(url, { ...init, credentials: 'omit', referrerPolicy: 'no-referrer' })
  .then((r) => (r.ok ? r.json() : Promise.reject(new Error('http-' + r.status))));

export function charRefsOf(p: PlayerSession, cast: Promise<CastPerson[]> | CastPerson[], animated: boolean, stillsOf: StillsOf, current: () => boolean, tmdb: Tmdb): Promise<CharRef[]> {
  if (!p.whoChars) {
    const alive = current;
    p.whoChars = (async () => {
      const [{ charRefs }, people, info] = await Promise.all([import('../faces/charRefs'), cast, titleInfo(p, animated, tmdb)]);
      return charRefs(people, info, { fetchJson, stillsOf, storage: storage() }, alive);
    })();
    const job = p.whoChars;
    job.then((refs) => {
      if (!refs.length && !current()) p.whoChars = null;
      else p.whoCharsReady = refs.length > 0;
    }, () => { p.whoChars = null; });
  }
  return p.whoChars as Promise<CharRef[]>;
}

export async function warmChars(p: PlayerSession, cast: Promise<CastPerson[]> | CastPerson[], animated: boolean, stillsOf: StillsOf, current: () => boolean, tmdb: Tmdb): Promise<void> {
  const refs = await charRefsOf(p, cast, animated, stillsOf, current, tmdb);
  if (!refs.length || !current()) return;
  const c = await import('../faces/characters');
  await c.warmChars(refs, () => current() && !document.hidden);
}

export async function identifyCharsFor(p: PlayerSession, cast: Promise<CastPerson[]> | CastPerson[], animated: boolean, stillsOf: StillsOf, current: () => boolean, tmdb: Tmdb, frame: HTMLCanvasElement, opts: CharOptions): Promise<CharResult> {
  if (!animated && !p.whoCharsReady) return { matches: [], ranking: [] };
  const refs = await charRefsOf(p, cast, animated, stillsOf, current, tmdb);
  if (!refs.length) return { matches: [], ranking: [] };
  const c = await import('../faces/characters');
  return c.identifyChars(frame, refs, { ...opts, warmCold: animated });
}
