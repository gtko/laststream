/* Choisir plus vite (LAST-1693) : humeurs et durées traduites en requête TMDB discover, pile de titres à swiper,
 * moteur du duel (deux titres côte à côte, 5 tours qui affinent) et séances partagées du foyer (API /user/.../pick). */
import { isKidProfile } from './auth';
import { keepVisible } from './homeFilters';
import { kidGenreOk } from './kid';
import { tmdb } from './lt';
import { call } from './userApi';
import { t as tr } from '../i18n';
import { swap } from './arrays';

type PickMedia = 'movie' | 'tv';

/** Humeur : genres TMDB voulus (« | » = l'un ou l'autre) et exclus, pour les films et pour les séries. */
interface Mood {
  id: string;
  label: string;
  hint: string;
  movie: { with?: string; without?: string };
  tv: { with?: string; without?: string };
}

export const MOODS: readonly Mood[] = [
  { id: 'leger', label: tr('Léger'), hint: tr('Rire, sourire, rien de lourd'), movie: { with: '35|10751|16', without: '27,53,10752,80' }, tv: { with: '35|10751|16', without: '80,9648,10768' } },
  { id: 'frissons', label: tr('Frissons'), hint: tr('Peur, suspense, cœur qui bat'), movie: { with: '27|53', without: '10751,16' }, tv: { with: '9648|80', without: '10751,16,35' } },
  { id: 'pleurer', label: tr('Je veux pleurer'), hint: tr('Émotion garantie'), movie: { with: '18', without: '27,53,28,35,878' }, tv: { with: '18', without: '35,10759,10765,80' } },
  { id: 'famille', label: tr('En famille'), hint: tr('Pour tous les âges'), movie: { with: '10751|16', without: '27,53,80' }, tv: { with: '10751|10762|16', without: '80' } },
  { id: 'adrenaline', label: tr('Adrénaline'), hint: tr('Action, poursuites, explosions'), movie: { with: '28|12', without: '27,10751' }, tv: { with: '10759' } },
  { id: 'evasion', label: tr('Évasion'), hint: tr('Autres mondes, science-fiction, fantastique'), movie: { with: '14|878' }, tv: { with: '10765' } },
  { id: 'enigme', label: tr('Énigme'), hint: tr('Enquêtes et mystères'), movie: { with: '9648|80' }, tv: { with: '9648|80' } },
];

/** Durée : bornes de `with_runtime` (minutes) ; pour une série, la durée d'un épisode. */
interface Length {
  id: string;
  movie: { label: string; gte?: number; lte?: number };
  tv: { label: string; gte?: number; lte?: number };
}

export const LENGTHS: readonly Length[] = [
  { id: 'court', movie: { label: tr('Moins d’1 h 30'), gte: 60, lte: 90 }, tv: { label: tr('Épisodes courts'), lte: 30 } },
  { id: 'moyen', movie: { label: tr('Moins de 2 h'), gte: 60, lte: 120 }, tv: { label: tr('Moins d’1 h par épisode'), lte: 60 } },
  { id: 'long', movie: { label: tr('Une grande soirée'), gte: 140 }, tv: { label: tr('Épisodes longs'), gte: 50 } },
];

export interface PickFilters {
  media: PickMedia;
  mood?: string;
  length?: string;
}

const moodOf = (id: string | undefined): Mood | undefined => MOODS.find((m) => m.id === id);
const lengthOf = (id: string | undefined): Length | undefined => LENGTHS.find((l) => l.id === id);

/** Résumé lisible des filtres (« Léger · Moins d'1 h 30 »), vide sans filtre. */
export function filtersLabel(f: PickFilters): string {
  const mood = moodOf(f.mood);
  const len = lengthOf(f.length);
  return [mood?.label, len?.[f.media].label].filter(Boolean).join(' · ');
}

/**
 * Durée choisie d'après l'heure (« Ce soir ? ») quand on n'en a pas imposé : le soir, un film doit finir vers minuit.
 * Entre 18 h et minuit : moins d'1 h 30 s'il reste moins de 1 h 50, moins de 2 h s'il reste moins de 2 h 20 ; après
 * minuit (jusqu'à 5 h) : court. Le reste de la journée et pour une série : aucune contrainte. Pur, testable.
 */
export function autoLength(media: PickMedia, now: Date = new Date()): string {
  if (media === 'tv') return '';
  const h = now.getHours();
  if (h < 5) return 'court';
  if (h < 18) return '';
  const left = 24 * 60 - (h * 60 + now.getMinutes());
  return left < 110 ? 'court' : left < 140 ? 'moyen' : '';
}

const iso = (d: Date): string => d.toISOString().slice(0, 10);

/**
 * Paramètres TMDB discover d'une sélection (pur, testable). Des titres connus et bien notés, déjà sortis (un film depuis
 * au moins 45 jours : sorti du cinéma), triés par popularité.
 */
export function discoverParams(f: PickFilters, page: number, today: Date = new Date()): Record<string, string> {
  const tv = f.media === 'tv';
  const p: Record<string, string> = {
    sort_by: 'popularity.desc',
    include_adult: 'false',
    page: String(page),
    'vote_count.gte': tv ? '80' : '150',
    'vote_average.gte': '6.2',
  };
  const mood = moodOf(f.mood)?.[f.media];
  if (mood?.with) p.with_genres = mood.with;
  if (mood?.without) p.without_genres = mood.without;
  const len = lengthOf(f.length)?.[f.media];
  if (len?.gte) p['with_runtime.gte'] = String(len.gte);
  if (len?.lte) p['with_runtime.lte'] = String(len.lte);
  const until = new Date(today.getTime() - (tv ? 0 : 45) * 86_400_000);
  p[tv ? 'first_air_date.lte' : 'primary_release_date.lte'] = iso(until);
  return p;
}

/** Titre réduit pour le swipe et le duel. */
export interface PickTitle {
  key: string;
  type: PickMedia;
  id: number;
  name: string;
  posterPath: string;
  backdropPath: string;
  year: string;
  overview: string;
  genreIds: number[];
  vote: number;
}

/* eslint-disable @typescript-eslint/no-explicit-any */
export function toPickTitle(raw: any, media: PickMedia): PickTitle | null {
  if (!raw || typeof raw.id !== 'number') return null;
  return {
    key: media + ':' + raw.id,
    type: media,
    id: raw.id,
    name: String(raw.title || raw.name || raw.original_title || raw.original_name || ''),
    posterPath: raw.poster_path || '',
    backdropPath: raw.backdrop_path || '',
    year: String(raw.release_date || raw.first_air_date || '').slice(0, 4),
    overview: raw.overview || '',
    genreIds: Array.isArray(raw.genre_ids) ? raw.genre_ids : [],
    vote: typeof raw.vote_average === 'number' ? raw.vote_average : 0,
  };
}
/* eslint-enable @typescript-eslint/no-explicit-any */

/** Mélange déterministe si `rand` est fourni (tests), sinon Math.random. */
function shuffle<T>(list: readonly T[], rand: () => number = Math.random): T[] {
  const out = list.slice();
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    swap(out, i, j);
  }
  return out;
}

/**
 * Pile de titres pour une sélection : une page de tête (les plus populaires) et deux pages tirées plus loin, pour ne pas
 * revoir les mêmes titres à chaque fois. Vus, masqués et genres bannis sont retirés (filtres de l'accueil) ; profil
 * enfant : seulement les genres autorisés. Sans affiche, un titre ne se présente pas : retiré aussi.
 */
export async function buildDeck(f: PickFilters, size = 40): Promise<PickTitle[]> {
  const first = await tmdb<{ results?: unknown[]; total_pages?: number }>('discover/' + f.media, discoverParams(f, 1));
  const pages = Math.min(Number(first?.total_pages) || 1, 12);
  const extra = shuffle(Array.from({ length: Math.max(0, pages - 1) }, (_, i) => i + 2)).slice(0, 2);
  const more = await Promise.all(extra.map((page) => tmdb<{ results?: unknown[] }>('discover/' + f.media, discoverParams(f, page)).catch(() => null)));
  const seen = new Set<string>();
  const all: PickTitle[] = [];
  for (const json of [first, ...more]) {
    for (const raw of json?.results ?? []) {
      const it = toPickTitle(raw, f.media);
      if (!it || !it.posterPath || seen.has(it.key)) continue;
      seen.add(it.key);
      all.push(it);
    }
  }
  let kept = keepVisible(all);
  if (isKidProfile()) kept = kept.filter((x) => kidGenreOk(x.genreIds));
  // Les plus populaires d'abord, mais pas toujours dans le même ordre : mélange par tranches de 8.
  const out: PickTitle[] = [];
  for (let i = 0; i < kept.length; i += 8) out.push(...shuffle(kept.slice(i, i + 8)));
  return out.slice(0, size);
}

// ---------- Duel ----------

/** Un duel : deux titres, un tour. `rounds` tours en tout ; le gagnant reste et affronte un nouveau challenger. */
export interface DuelState {
  pool: PickTitle[];
  left: PickTitle;
  right: PickTitle;
  round: number;
  rounds: number;
  winners: PickTitle[];
  losers: PickTitle[];
}

const used = (s: Pick<DuelState, 'winners' | 'losers'>, extra: PickTitle[] = []): Set<string> =>
  new Set([...s.winners, ...s.losers, ...extra].map((x) => x.key));

/**
 * Score d'affinité d'un candidat : +2 par genre partagé avec un titre préféré, -1,5 par genre partagé avec un titre
 * écarté, petit bonus de note. Le challenger suivant est le meilleur score : le duel resserre vers ce qui plaît.
 */
export function affinity(cand: PickTitle, winners: readonly PickTitle[], losers: readonly PickTitle[]): number {
  let s = 0;
  for (const w of winners) for (const g of cand.genreIds) if (w.genreIds.includes(g)) s += 2;
  for (const l of losers) for (const g of cand.genreIds) if (l.genreIds.includes(g)) s -= 1.5;
  return s + cand.vote / 10;
}

/** Premier tour : deux titres populaires de genres différents (pour que le choix dise quelque chose). */
export function startDuel(pool: readonly PickTitle[], rounds = 5): DuelState | null {
  const [left, second] = pool;
  if (!left || !second) return null;
  const right = pool.slice(1).find((x) => !x.genreIds.some((g) => left.genreIds.includes(g))) ?? second;
  return { pool: pool.slice(), left, right, round: 1, rounds: Math.min(rounds, pool.length - 1), winners: [], losers: [] };
}

/** Choix d'un côté : le gagnant reste, le perdant sort, le challenger suivant est le plus proche des choix. null : fini. */
export function chooseDuel(s: DuelState, side: 'left' | 'right'): DuelState | null {
  const winner = side === 'left' ? s.left : s.right;
  const loser = side === 'left' ? s.right : s.left;
  const winners = [...s.winners, winner];
  const losers = [...s.losers, loser];
  if (s.round >= s.rounds) return null;
  const taken = used({ winners, losers });
  const rest = s.pool.filter((x) => !taken.has(x.key));
  let best = rest[0];
  if (!best) return null;
  let bestScore = -Infinity;
  for (const c of rest) {
    const sc = affinity(c, winners, losers);
    if (sc > bestScore) { best = c; bestScore = sc; }
  }
  // Le challenger prend la place du perdant : le gagnant ne change pas de côté.
  return { ...s, winners, losers, round: s.round + 1, left: side === 'left' ? winner : best, right: side === 'left' ? best : winner };
}

/** Fin du duel : le titre retenu et trois autres « dans la même veine » parmi ceux qui n'ont pas été montrés. */
export function duelResult(s: DuelState, side: 'left' | 'right'): { winner: PickTitle; also: PickTitle[]; genres: number[] } {
  const winner = side === 'left' ? s.left : s.right;
  const loser = side === 'left' ? s.right : s.left;
  const winners = [...s.winners, winner];
  const losers = [...s.losers, loser];
  const taken = used({ winners, losers });
  const also = s.pool
    .filter((x) => !taken.has(x.key))
    .map((x) => ({ x, sc: affinity(x, winners, losers) }))
    .sort((a, b) => b.sc - a.sc)
    .slice(0, 3)
    .map((e) => e.x);
  // Genres les plus présents parmi les titres préférés (pour dire ce qui a guidé le choix).
  const count = new Map<number, number>();
  for (const w of winners) for (const g of w.genreIds) count.set(g, (count.get(g) ?? 0) + 1);
  const genres = [...count.entries()].sort((a, b) => b[1] - a[1]).slice(0, 2).map(([g]) => g);
  return { winner, also, genres };
}

// ---------- Séance partagée du foyer (serveur) ----------

export interface PickCard {
  k: string;
  n: string;
  p?: string;
  b?: string;
  y?: string;
}

interface PickMember {
  id: string;
  name: string;
  avatar: string | null;
  avatarColor: string | null;
  voted: number;
}

interface PickSession {
  id: string;
  createdBy: string;
  filters: PickFilters;
  deck: PickCard[];
  createdAt: string;
  expiresAt: string;
  members: PickMember[];
  joined: boolean;
  mine: Record<string, 0 | 1>;
  matches: string[];
  near: string[];
}

type PickReply = { session: PickSession | null };

const P = (profileId: string) => '/profiles/' + encodeURIComponent(profileId) + '/pick';

export const toCard = (it: PickTitle): PickCard => ({
  k: it.key,
  n: it.name.slice(0, 200) || '?',
  ...(/^\/[A-Za-z0-9_-]{1,80}\.(jpg|png|webp)$/.test(it.posterPath) ? { p: it.posterPath } : {}),
  ...(/^\/[A-Za-z0-9_-]{1,80}\.(jpg|png|webp)$/.test(it.backdropPath) ? { b: it.backdropPath } : {}),
  ...(/^\d{4}$/.test(it.year) ? { y: it.year } : {}),
});

/** Titre minimal reconstruit depuis une carte de séance (genres et résumé arrivent avec le détail). */
export function fromCard(c: PickCard): PickTitle {
  const [type, id] = c.k.split(':');
  return { key: c.k, type: type === 'tv' ? 'tv' : 'movie', id: Number(id), name: c.n, posterPath: c.p ?? '', backdropPath: c.b ?? '', year: c.y ?? '', overview: '', genreIds: [], vote: 0 };
}

export const getPick = (profileId: string) => call<PickReply>(P(profileId), { profileId }).then((r) => r.session);
export const openPick = (profileId: string, filters: PickFilters, deck: PickTitle[]) =>
  call<PickReply>(P(profileId), { profileId, method: 'POST', body: { filters, deck: deck.map(toCard) } }).then((r) => r.session);
export const joinPick = (profileId: string, sid: string) =>
  call<PickReply>(P(profileId) + '/' + encodeURIComponent(sid) + '/join', { profileId, method: 'POST' }).then((r) => r.session);
export const votePick = (profileId: string, sid: string, votes: { k: string; v: 0 | 1 }[]) =>
  call<PickReply>(P(profileId) + '/' + encodeURIComponent(sid) + '/votes', { profileId, method: 'POST', body: { votes } }).then((r) => r.session);
export const endPick = (profileId: string, sid: string) =>
  call<void>(P(profileId) + '/' + encodeURIComponent(sid), { profileId, method: 'DELETE' });
