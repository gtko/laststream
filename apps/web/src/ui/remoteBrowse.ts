import { isKidProfile } from '../data/auth';
import { keepVisible } from '../data/homeFilters';
import { kidGenreOk } from '../data/kid';
import { tmdb } from '../data/lt';
import { getDetail, register, toItem } from './catalog';
import { detailEl } from './dom';
import { ficheHash } from './ficheRoute';
import { state } from './state';
import { t } from '../i18n';

export interface BrowseItem { k: string; n: string; p: string; y: string }
export interface BrowseRow { t: string; items: BrowseItem[] }

const MAX_ROWS = 8;
const PER_ROW = 14;
const MAX_RESULTS = 30;
const TEXT_MAX = 80;
const OVERVIEW_MAX = 700;

interface CatalogItem { key: string; type: 'movie' | 'tv'; id: number; name: string; poster?: string; posterPath?: string; year?: string }

const clip = (s: unknown, n: number): string => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, n);

export function posterPathOf(it: { posterPath?: string; poster?: string } | undefined, src?: string): string {
  const raw = it?.posterPath || it?.poster || src || '';
  const m = /^(?:https:\/\/image\.tmdb\.org\/t\/p\/[a-z0-9]+)?(\/[A-Za-z0-9_-]+\.(?:jpg|jpeg|png|webp))$/.exec(raw);
  return m ? (m[1] as string) : '';
}

const itemOf = (it: CatalogItem): BrowseItem => ({ k: it.key, n: clip(it.name, TEXT_MAX), p: posterPathOf(it), y: clip(it.year, 4) });

function tileItem(tile: HTMLElement, key: string): BrowseItem {
  const known = state.byKey.get(key) as CatalogItem | undefined;
  const name = known?.name || tile.querySelector('.card-title')?.textContent || '';
  return { k: key, n: clip(name, TEXT_MAX), p: posterPathOf(known, tile.querySelector('img')?.getAttribute('src') || ''), y: clip(known?.year, 4) };
}

function rowOf(sec: HTMLElement): BrowseRow | null {
  const title = clip(sec.querySelector('.row-title')?.textContent, TEXT_MAX);
  const seen = new Set<string>();
  const items: BrowseItem[] = [];
  for (const tile of sec.querySelectorAll<HTMLElement>('[data-tile]')) {
    const key = tile.dataset.tile || '';
    if (!/^(movie|tv):\d+$/.test(key) || seen.has(key)) continue;
    seen.add(key);
    items.push(tileItem(tile, key));
    if (items.length >= PER_ROW) break;
  }
  return title && items.length ? { t: title, items } : null;
}

function loadedRows(): BrowseRow[] {
  const data = state.data as { rows?: { top?: CatalogItem[]; start?: CatalogItem[] } } | null;
  const lists: [string, CatalogItem[] | undefined][] = [['Top 10', data?.rows?.top], [t('Tendances'), data?.rows?.start]];
  return lists.filter(([, list]) => list?.length).map(([title, list]) => ({ t: title, items: keepVisible<CatalogItem>(list as CatalogItem[]).slice(0, PER_ROW).map(itemOf) }));
}

export function homeRows(root: ParentNode = document): BrowseRow[] {
  const rows = [...root.querySelectorAll<HTMLElement>('section.row-section')].map(rowOf).filter((r): r is BrowseRow => r !== null).slice(0, MAX_ROWS);
  return rows.length ? rows : loadedRows();
}

interface RawResult { media_type?: string; poster_path?: string | null; genre_ids?: number[] }

export async function findTitles(q: string): Promise<BrowseItem[]> {
  const query = q.trim();
  if (query.length < 2) return [];
  const json = await tmdb<{ results?: RawResult[] }>('search/multi', { query, include_adult: 'false' });
  const kid = isKidProfile();
  const ok = (json.results || []).filter((r) => (r.media_type === 'movie' || r.media_type === 'tv') && r.poster_path && (!kid || kidGenreOk(r.genre_ids)));
  return keepVisible<CatalogItem>(ok.map((r) => register(toItem(r)) as CatalogItem)).slice(0, MAX_RESULTS).map(itemOf);
}

async function itemFor(key: string): Promise<CatalogItem | null> {
  const known = state.byKey.get(key) as CatalogItem | undefined;
  if (known) return known;
  const [type, id] = key.split(':');
  const raw = await tmdb<Record<string, unknown>>(type + '/' + id);
  return register(toItem(raw, type)) as CatalogItem;
}

export interface TitleDetail {
  k: string; n: string; y: string; p: string; b: string; o: string; g: string[]; rt: string; s: number; tr: string[];
}

export async function titleDetail(key: string): Promise<TitleDetail | null> {
  const it = await itemFor(key);
  if (!it) return null;
  const d = (await getDetail(it)) as null | { name?: string; overview?: string; genres?: string[]; runtime?: string; seasons?: number; trailers?: { key: string }[] };
  const backdrop = (it as { backdropPath?: string }).backdropPath || '';
  return {
    k: it.key, n: clip(d?.name || it.name, TEXT_MAX), y: clip(it.year, 4), p: posterPathOf(it), b: posterPathOf({ posterPath: backdrop }),
    o: clip(d?.overview, OVERVIEW_MAX), g: (d?.genres || []).slice(0, 3).map((g) => clip(g, 30)), rt: clip(d?.runtime, 20), s: Number(d?.seasons) || 0,
    tr: (d?.trailers || []).map((x) => x.key).filter((k) => /^[\w-]{6,20}$/.test(k)).slice(0, 3),
  };
}

export async function openTitle(key: string, play: boolean, wait = (ms: number) => new Promise((r) => setTimeout(r, ms))): Promise<boolean> {
  const [type, id] = key.split(':');
  const hash = ficheHash(type, id);
  if (location.hash !== hash) location.hash = hash;
  if (!play) return true;
  for (let i = 0; i < 50; i++) {
    const btn = detailEl?.querySelector<HTMLElement>('[data-play]');
    if (btn && state.ficheKey === key) { btn.click(); return true; }
    await wait(100);
  }
  return false;
}
