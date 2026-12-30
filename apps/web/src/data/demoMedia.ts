import { tmdb } from './lt';
import type { LibraryEntry, ProgressEntry, RatingEntry } from './userStore';
import { LATER_KEY, LIBRARY_KEY, PROGRESS_KEY, RATINGS_KEY, progressKey } from './userStore';
import { t } from '../i18n';

interface DemoSubtitle {
  lang: string;
  file: string;
}

export interface DemoFilm {
  key: string;
  id: number;
  title: string;
  file: string;
  subs: DemoSubtitle[];
  durationSec: number;
  credit: string;
}

export const DEMO_FILMS: readonly [DemoFilm, ...DemoFilm[]] = [
  {
    key: 'movie:133701', id: 133701, title: 'Tears of Steel', file: 'tears-of-steel-1080p.mp4',
    subs: [{ lang: 'en', file: 'tears-of-steel-en.srt' }, { lang: 'fr', file: 'tears-of-steel-fr.srt' }],
    durationSec: 734, credit: '© Blender Foundation · CC BY 3.0',
  },
  {
    key: 'movie:891761', id: 891761, title: 'Sprite Fright', file: 'sprite-fright-1080p.mp4',
    subs: [],
    durationSec: 629, credit: '© Blender Studio · CC BY 4.0',
  },
  {
    key: 'movie:45745', id: 45745, title: 'Sintel', file: 'sintel-1080p.mp4',
    subs: ['en', 'fr', 'es', 'de', 'it'].map((lang) => ({ lang, file: 'sintel-' + lang + '.srt' })),
    durationSec: 888, credit: '© Blender Foundation · durian.blender.org · CC BY 3.0',
  },
  {
    key: 'movie:10378', id: 10378, title: 'Big Buck Bunny', file: 'big-buck-bunny-1080p.mp4',
    subs: [],
    durationSec: 596, credit: '© Blender Foundation · peach.blender.org · CC BY 3.0',
  },
  {
    key: 'movie:358332', id: 358332, title: 'Cosmos Laundromat', file: 'cosmos-laundromat-1080p.mp4',
    subs: [],
    durationSec: 730, credit: '© Blender Institute · gooseberry.blender.org · CC BY 4.0',
  },
  {
    key: 'movie:1062079', id: 1062079, title: 'Charge', file: 'charge-1080p.mp4',
    subs: [],
    durationSec: 262, credit: '© Blender Studio · CC BY 4.0',
  },
];

export const demoFilmFor = (key: string | undefined | null): DemoFilm | null => DEMO_FILMS.find((f) => f.key === key) ?? null;

export const demoMediaUrl = (base: string, file: string): string => base.replace(/\/+$/, '') + '/demo/media/' + file;

export const DEMO_FREE_ONLY_MSG = t('Démo : seuls les films libres (Tears of Steel, Sprite Fright) se lisent.');

const SHOWCASE: ReadonlyArray<{ type: 'movie' | 'tv'; id: number }> = [
  { type: 'movie', id: 438631 },
  { type: 'tv', id: 94605 },
  { type: 'movie', id: 157336 },
  { type: 'tv', id: 100088 },
  { type: 'movie', id: 496243 },
];

interface TmdbBrief { title?: string; name?: string; poster_path?: string | null; backdrop_path?: string | null; release_date?: string; first_air_date?: string }

async function brief(type: 'movie' | 'tv', id: number): Promise<TmdbBrief | null> {
  try {
    return await tmdb<TmdbBrief>(type + '/' + id);
  } catch {
    return null;
  }
}

const entryOf = (type: 'movie' | 'tv', id: number, b: TmdbBrief | null | undefined, fallback: string, addedAt: number): LibraryEntry => ({
  id, type, title: b?.title || b?.name || fallback, poster: b?.poster_path || '', year: (b?.release_date || b?.first_air_date || '').slice(0, 4) || undefined, addedAt,
});

export async function seedDemoContent(mem: Storage, now = Date.now()): Promise<void> {
  const [films, shows] = await Promise.all([
    Promise.all(DEMO_FILMS.map((f) => brief('movie', f.id))),
    Promise.all(SHOWCASE.map((s) => brief(s.type, s.id))),
  ]);
  const minute = 60_000;
  const library: LibraryEntry[] = [
    ...DEMO_FILMS.map((f, i) => entryOf('movie', f.id, films[i], f.title, now - (i + 1) * 60 * minute)),
    ...SHOWCASE.slice(0, 3).map((s, i) => entryOf(s.type, s.id, shows[i], '', now - (i + 3) * 24 * 60 * minute)),
  ].filter((e) => e.title);
  const later: LibraryEntry[] = SHOWCASE.slice(3).map((s, i) => entryOf(s.type, s.id, shows[3 + i], '', now - (i + 1) * 3 * 60 * minute)).filter((e) => e.title);
  const tos = DEMO_FILMS[0];
  const tosBrief = films[0];
  const progress: Record<string, ProgressEntry> = {
    [progressKey(tos.key)]: {
      key: tos.key, type: 'movie', id: tos.id, title: tosBrief?.title || tos.title, poster: tosBrief?.poster_path || '', backdrop: tosBrief?.backdrop_path || undefined,
      position: 255, duration: tos.durationSec, updatedAt: now - 20 * minute,
    },
  };
  const rated = (i: number, rating: number, days: number): RatingEntry | null => {
    const s = SHOWCASE[i];
    if (!s) return null;
    const e = entryOf(s.type, s.id, shows[i], '', 0);
    return e.title ? { type: e.type, id: e.id, title: e.title, year: e.year ?? '', rating, updatedAt: now - days * 24 * 60 * minute } : null;
  };
  const ratings = [rated(2, 5, 9), rated(4, 4.5, 12)].filter((r): r is RatingEntry => r !== null);
  mem.setItem(LIBRARY_KEY, JSON.stringify(library));
  mem.setItem(LATER_KEY, JSON.stringify(later));
  mem.setItem(PROGRESS_KEY, JSON.stringify(progress));
  mem.setItem(RATINGS_KEY, JSON.stringify(ratings));
}
