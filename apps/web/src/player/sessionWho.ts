import { S, miniState, storeGet, storeSet } from './sessionState';
import { closePlayer } from './sessionClose';
import { minimizePlayer } from './sessionUi';
import { shellHasFrames } from './shell';
import { grabMpvFrame } from './mpvFrame';
import { fetchFull } from '../ui/ficheModel';
import { IMG } from '../ui/constants';
import { tmdb, whoAi } from '../data/lt';
import { register, toItem } from '../ui/catalog';
import { inLater, toggleLaterToast } from '../ui/library';
import { getLocale, t as tr, tn } from '../i18n';
import type { CastPerson, FaceMatch } from '../faces/match';
import type { AvEngine } from './avEngine';
import type { MpvEngine, NativeEngine } from './engines';
import type { Work, WhoSource } from './whoView';
import type { PlayerEngine, PlayerSession, PlayerUI } from './sessionTypes';
import { unlockFeature } from '../data/features';
import { lowEndDevice } from './lowEnd';

const ui = (): PlayerUI => S.ui as PlayerUI;
interface TmdbCredit { id: number; name?: string; character?: string; profile_path?: string | null; total_episode_count?: number; roles?: Array<{ character: string }> }
interface TmdbImage { file_path: string; vote_count?: number; image_type?: string; media_type?: string; media?: { id: number } }
interface NativeFrame { id?: number | string; jpeg?: unknown }
interface NativeFace { x: number; y: number; w: number; h: number; name: string; role: string; personId: string }

export function playerCast(p: PlayerSession | null | undefined): CastPerson[] {
  const m = p && p.model;
  if (m && Array.isArray(m.cast) && m.cast.length) return m.cast as unknown as CastPerson[];
  return p && Array.isArray(p.whoCast) ? p.whoCast : [];
}

const VOICE_ROLE = /[([](?:voice|voix|voz|voce|stimme)\b/i;
const ANIMATION_GENRE = 16;
const LIVE_ACTION: ReadonlySet<string> = new Set(['movie:133701']);

export function isAnimated(p: PlayerSession | null | undefined): boolean {
  if (!p) return false;
  if (p.req && LIVE_ACTION.has(p.req.type + ':' + p.req.id)) return false;
  const m = p.model;
  const genres = (m && Array.isArray(m.genreIds) && m.genreIds) || (Array.isArray(p.whoGenres) && p.whoGenres) || [];
  if (genres.map(Number).includes(ANIMATION_GENRE)) return true;
  const top = playerCast(p).slice(0, 10);
  const voiced = top.filter((c) => c && VOICE_ROLE.test(String(c.role || ''))).length;
  return top.length >= 3 && voiced * 2 >= top.length;
}

function castOf(p: PlayerSession): CastPerson[] {
  return playerCast(p).filter((c) => c && c.photo && c.id != null);
}

export function ensureWhoCast(p: PlayerSession | null | undefined): void {
  if (!p || p.addon || p.whoCastAsked || castOf(p).length) return;
  const type = p.req && p.req.type;
  const id = p.req && p.req.id;
  if ((type !== 'movie' && type !== 'tv') || id == null) return;
  p.whoCastAsked = true;
  fetchFull(type, id).then((m: { cast?: CastPerson[]; genreIds?: number[] } | null) => {
    if (S.P !== p || !m || !Array.isArray(m.cast) || !m.cast.length) return;
    p.whoCast = m.cast;
    if (Array.isArray(m.genreIds)) p.whoGenres = m.genreIds;
    p.whoModel = m as PlayerSession['whoModel'];
    if (S.ui) S.ui.setWhoAvailable(whoAvailable(p));
    if (p.engine && p.engine.kind === 'native' && typeof (p.engine as NativeEngine).setWho === 'function') (p.engine as NativeEngine).setWho(whoOffered(p));
  }, () => {});
}

export function whoOffered(p: PlayerSession | null | undefined): boolean {
  return !!p && castOf(p).length > 0;
}

export function whoAvailable(p: PlayerSession | null | undefined): boolean {
  if (!p || !p.engine || !whoOffered(p)) return false;
  return p.engine.kind === 'html' || p.engine.kind === 'av' || (p.engine.kind === 'mpv' && shellHasFrames());
}

const MAX_PEOPLE = 40;

const personOf = (c: TmdbCredit, role: string | undefined): CastPerson => ({ id: c.id, name: c.name || '', role: role || '', photo: IMG('w185', c.profile_path) });

const NOT_LATIN = /[^\u0000-\u024F\u1E00-\u1EFF\s.'’·-]/;

async function latinNames(people: CastPerson[]): Promise<CastPerson[]> {
  await Promise.all(people.filter((x) => NOT_LATIN.test(x.name)).map(async (x) => {
    const r = await tmdb<{ also_known_as?: unknown[] }>('person/' + x.id).catch(() => null);
    const alt = r && Array.isArray(r.also_known_as) ? r.also_known_as.find((n): n is string => typeof n === 'string' && !!n.trim() && !NOT_LATIN.test(n)) : null;
    if (alt) x.name = alt.trim();
  }));
  return people;
}

function wideCast(p: PlayerSession): Promise<CastPerson[]> {
  const key = p.req && p.req.type === 'tv' && p.cur ? p.cur.season + ':' + p.cur.episode : 'film';
  if (p.whoWide && p.whoWide.key === key) return p.whoWide.list;
  const base = castOf(p);
  const list = (async () => {
    const out: CastPerson[] = [];
    const seen = new Set<string>();
    const add = (person: CastPerson | null) => {
      if (!person || person.id == null || !person.photo || seen.has(String(person.id))) return;
      seen.add(String(person.id));
      out.push({ ...person });
    };
    if (p.req && p.req.type === 'tv' && p.req.id != null) {
      const id = p.req.id;
      const [ep, all] = await Promise.all([
        p.cur && p.cur.season != null && p.cur.episode != null
          ? tmdb('tv/' + id + '/season/' + p.cur.season + '/episode/' + p.cur.episode + '/credits').catch(() => null) : null,
        tmdb('tv/' + id + '/aggregate_credits').catch(() => null),
      ]);
      if (ep) for (const c of [...(ep.cast || []), ...(ep.guest_stars || [])] as TmdbCredit[]) add(personOf(c, c.character));
      base.forEach(add);
      if (all && Array.isArray(all.cast)) {
        const ranked = ([...all.cast] as TmdbCredit[]).sort((a, b) => (b.total_episode_count || 0) - (a.total_episode_count || 0));
        for (const c of ranked) add(personOf(c, c.roles && c.roles[0] ? c.roles[0].character : ''));
      }
    } else base.forEach(add);
    return latinNames(out.slice(0, MAX_PEOPLE));
  })().catch(() => base);
  p.whoWide = { key, list };
  return list;
}

async function moreImages(person: CastPerson, p: PlayerSession): Promise<{ photos: string[]; stills: string[] }> {
  const title = p && p.req ? p.req : null;
  const [r, tagged] = await Promise.all([
    tmdb('person/' + person.id + '/images').catch(() => null),
    title && title.id != null ? tmdb('person/' + person.id + '/tagged_images').catch(() => null) : null,
  ]);
  const profiles = ((r && Array.isArray(r.profiles) ? r.profiles : []) as TmdbImage[]).sort((a, b) => (b.vote_count || 0) - (a.vote_count || 0));
  const photos: string[] = profiles.map((x) => IMG('w185', x.file_path)).filter((u: string) => u && u !== person.photo).slice(0, 5);
  const stills: string[] = ((tagged && Array.isArray(tagged.results) ? tagged.results : []) as TmdbImage[])
    .filter((x) => x && x.media && title && String(x.media.id) === String(title.id) && (x.media_type || '') === title.type && x.image_type !== 'poster')
    .map((x) => IMG('w1280', x.file_path)).filter(Boolean).slice(0, 3);
  return { photos, stills };
}

function moreOf(person: CastPerson, p: PlayerSession): Promise<{ photos: string[]; stills: string[] }> {
  const more = (p.whoMore ||= new Map());
  const key = String(person.id);
  let m = more.get(key);
  if (!m) {
    m = moreImages(person, p);
    more.set(key, m);
    m.catch(() => more.delete(key));
  }
  return m;
}

const stillsOf = (p: PlayerSession) => (person: CastPerson): Promise<string[]> => moreOf(person, p).then((m) => m.stills || []);

function warmCharacters(p: PlayerSession): Promise<void> {
  return import('./whoChars').then((w) => w.warmChars(p, wideCast(p), isAnimated(p), stillsOf(p), () => S.P === p, tmdb));
}

const WARM_RICH = 12;

async function warmWho(p: PlayerSession): Promise<void> {
  const r = await import('../faces/recognize');
  await r.prepare();
  const alive = () => S.P === p && !document.hidden;
  const cast = await wideCast(p);
  await r.warm(cast, alive);
  if (!alive()) return;
  const rich = await Promise.all(cast.slice(0, WARM_RICH).map((person) => moreOf(person, p).then((m) => ({ ...person, photos: m.photos, stills: m.stills }), () => person)));
  await r.warm(rich, alive);
}

function warmAll(p: PlayerSession): Promise<void> {
  const chars = (): Promise<void> => warmCharacters(p).catch(() => {});
  return isAnimated(p) ? chars() : warmWho(p).then(chars, chars);
}

const REWARM_MS = 60000;

const WHO_AUTO_KEY = 'laststream.player.whoAuto';
const AUTO_DELAY_MS = 300;
let autoTimer: ReturnType<typeof setTimeout> | 0 = 0;
let autoAt: number | null = null;
let dismissedAt: number | null = null;

export const whoAutoEnabled = () => { const v = storeGet(WHO_AUTO_KEY); return v === null || v === undefined || v === '' ? !lowEndDevice() : v !== '0'; };
export function toggleWhoAuto() { storeSet(WHO_AUTO_KEY, whoAutoEnabled() ? '0' : '1'); }

export function whoOnState(engine: PlayerEngine): void {
  const p = S.P;
  if (!p || p.engine !== engine || engine.kind === 'native') return;
  const st = engine.state();
  if (!st.paused) { clearTimeout(autoTimer); autoTimer = 0; dismissedAt = null; preloadWho(p); return; }
  if (autoTimer && autoAt !== null && Math.abs(st.time - autoAt) > 0.5) { clearTimeout(autoTimer); autoTimer = 0; }
  if (autoTimer || !whoAutoEnabled() || !whoAvailable(p)) return;
  autoAt = st.time;
  if (dismissedAt !== null && Math.abs(st.time - dismissedAt) < 0.3) return;
  autoTimer = setTimeout(() => {
    autoTimer = 0;
    const q = S.P;
    if (q !== p || isWhoOpen() || !q.startedAt || miniState.mini || ui().panel || document.hidden) return;
    const now = engine.state();
    if (!now.paused || now.ended || (dismissedAt !== null && Math.abs(now.time - dismissedAt) < 0.3)) return;
    void startWho(p, true);
  }, AUTO_DELAY_MS);
}

const PRELOAD_DELAY_MS = 8000;

function preloadWho(p: PlayerSession): void {
  if (p.whoPreload) {
    if (p.whoWarmAt && Date.now() - p.whoWarmAt > REWARM_MS && !document.hidden) {
      p.whoWarmAt = Date.now();
      void warmAll(p);
    }
    return;
  }
  if (!whoAvailable(p) || lowEndDevice()) return;
  p.whoPreload = setTimeout(() => {
    if (S.P !== p || document.hidden) { p.whoPreload = 0; return; }
    S.whoUsed = true;
    p.whoWarmAt = Date.now();
    void warmAll(p);
  }, PRELOAD_DELAY_MS);
}

let whoFrameTime: number | null = null;

const watched = new WeakSet<PlayerEngine>();

function avSource(engine: AvEngine): WhoSource {
  watchEngine(engine);
  return {
    async grab() {
      const f = await engine.grabFrame(1280);
      const rec = await import('../faces/recognize');
      return rec.frameFromRgba(f.width, f.height, f.rgba as Uint8ClampedArray<ArrayBuffer>);
    },
    surface: () => { const s: HTMLElement = engine.surface() || engine.box; return { left: s.offsetLeft, top: s.offsetTop, width: s.clientWidth, height: s.clientHeight, fit: 'fill' }; },
    watch: () => () => {},
  };
}

function watchEngine(engine: PlayerEngine): void {
  if (!watched.has(engine)) {
    watched.add(engine);
    engine.on('state', () => {
      if (!isWhoOpen() || !S.P || S.P.engine !== engine) return;
      const st = engine.state();
      if (!st.paused || (whoFrameTime !== null && Math.abs(st.time - whoFrameTime) > 0.5)) closeWho();
    });
  }
}

function mpvSource(engine: MpvEngine, root: HTMLElement): WhoSource {
  watchEngine(engine);
  return {
    async grab() {
      const f = await grabMpvFrame(engine, 1280);
      const rec = await import('../faces/recognize');
      return rec.frameFromRgba(f.width, f.height, f.rgba);
    },
    surface: () => ({ left: 0, top: 0, width: root.clientWidth, height: root.clientHeight, fit: 'contain' }),
    watch: () => () => {},
  };
}

export function isWhoOpen() {
  return !!(S.who && S.who.open);
}

export function closeWho() {
  if (S.who) S.who.close();
  S.who = null;
}

export function whoKey(e: KeyboardEvent): boolean {
  return !!(S.who && S.who.open && S.who.key(e));
}

export function whoBack(): boolean {
  return isWhoOpen() && whoKey(new KeyboardEvent('keydown', { key: 'GoBack' }));
}

export async function toggleWho(): Promise<void> {
  const p = S.P;
  if (!p || !whoAvailable(p)) return;
  if (isWhoOpen()) { closeWho(); return; }
  const e = p.engine as PlayerEngine;
  if (!e.state().paused) e.pause();
  ui().closePanel(true);
  await startWho(p, false);
}

async function startWho(p: PlayerSession, auto: boolean): Promise<void> {
  S.whoUsed = true;
  unlockFeature('qui-ecran');
  clearTimeout(autoTimer);
  autoTimer = 0;
  const [{ openWho, videoSource }, { worksOf, workRaw }] = await Promise.all([import('./whoView'), import('./whoWorks')]);
  if (S.P !== p || isWhoOpen()) return;
  const e = p.engine as PlayerEngine;
  const source = e.kind === 'mpv' ? mpvSource(e as MpvEngine, ui().root) : e.kind === 'av' ? avSource(e as AvEngine) : videoSource(ui().video);
  const at = e.state().time;
  whoFrameTime = at;
  const animated = isAnimated(p);
  S.who = openWho(ui().root, source, wideCast(p), {
    auto,
    animated,
    characters: (frame, opts) => import('./whoChars').then((w) => w.identifyCharsFor(p, wideCast(p), animated, stillsOf(p), () => S.P === p, tmdb, frame, opts)),
    morePhotos: (person) => moreOf(person, p),
    learn: (person, prints) => {
      if (person.charKey) void import('../faces/characters').then((c) => c.learnChar(person.charKey as string, prints)).catch(() => {});
      else void import('../faces/recognize').then((r) => r.learn(person.id, prints)).catch(() => {});
    },
    person: openPerson,
    works: (person) => worksOf(person, p, tmdb),
    later: { has: inLater, toggle: (w: Work) => toggleLaterToast(register(toItem(workRaw(w), w.type))) },
    title: openTitle,
    preview: previewOf,
    cast: () => ui().openPanel('info'),
    askAi: (q) => askAi(p, at, q, animated),
    closed: () => {
      dismissedAt = at;
      if (S.who && !S.who.open) S.who = null;
    },
  });
}

function aiLanguage() {
  const raw = String(getLocale() || 'fr').replace('_', '-');
  const [l, r] = raw.split('-');
  return r && /^[a-zA-Z]{2}$/.test(r) ? l.toLowerCase() + '-' + r.toUpperCase() : l.toLowerCase().slice(0, 2);
}

async function askAi(p: PlayerSession, at: number, q: object, animated = false) {
  unlockFeature('demander-ia');
  const req = p.req || {};
  const people = await wideCast(p);
  const a = await whoAi({
    ...q,
    tmdbId: req.id, type: req.type, time: at,
    season: req.type === 'tv' && p.cur ? p.cur.season : undefined,
    episode: req.type === 'tv' && p.cur ? p.cur.episode : undefined,
    title: (p.model && p.model.name) || req.name || '',
    language: aiLanguage(),
    animated: animated || undefined,
    cast: people.map((c: CastPerson) => ({ id: Number(c.id), name: c.name, role: c.role })),
  });
  if (a && a.actor) a.actor.photo = a.actor.profilePath ? IMG('h632', a.actor.profilePath) : '';
  return a;
}

async function previewOf(w: Work) {
  const m = await fetchFull(w.type, w.id);
  return {
    name: m.name, year: m.year, tagline: m.tagline, overview: m.overview, genres: m.genres, minutes: m.minutes,
    seasons: m.nSeasons, vote: m.vote, cert: m.cert || '', poster: IMG('w342', m.posterPath), backdrop: IMG('w1280', m.backdropPath),
  };
}

function openTitle(key: string): void {
  if (!key) return;
  closeWho();
  if (!minimizePlayer()) closePlayer();
  location.hash = '#/' + key.replace(':', '/');
}

export function openPerson(id: string): void {
  if (!id) return;
  closeWho();
  if (!minimizePlayer()) closePlayer();
  location.hash = '#/person/' + id;
}

export function forgetWho() {
  closeWho();
  if (S.whoUsed) {
    void import('../faces/recognize').then((m) => m.forget()).catch(() => {});
    void import('../faces/characters').then((m) => m.forgetChars()).catch(() => {});
  }
}

export async function onNativeWhoFrame(engine: PlayerEngine, d: NativeFrame | null): Promise<void> {
  const p = S.P;
  if (!p || p.engine !== engine || !d || typeof d.jpeg !== 'string') return;
  S.whoUsed = true;
  unlockFeature('qui-ecran');
  const jpeg = d.jpeg;
  const reply = (faces: NativeFace[], message: string) => (engine as NativeEngine).whoResult({ id: Number(d.id) || 0, faces, message });
  if (isAnimated(p)) {
    try {
      const rec = await import('../faces/recognize');
      const frame = await rec.frameFromJpeg(jpeg);
      const w = await import('./whoChars');
      const { matches } = await w.identifyCharsFor(p, wideCast(p), true, stillsOf(p), () => S.P === p, tmdb, frame, {});
      if (S.P !== p) return;
      const named = matches.filter((m): m is FaceMatch & { person: CastPerson } => !!m.person);
      reply(named.map((m) => ({
        x: m.box.x / frame.width, y: m.box.y / frame.height, w: m.box.width / frame.width, h: m.box.height / frame.height,
        name: m.person.name + (m.likely && m.candidates[0] ? ' · ' + m.candidates[0].likeness + ' %' : ''),
        role: m.person.role,
        personId: String(m.person.id),
      })), named.length ? tn(named.length, '{n} personnage reconnu', '{n} personnages reconnus')
        : tr('Dessin animé : je ne reconnais aucun personnage avec certitude. Le casting du titre montre les personnages et leurs voix.'));
    } catch (_) {
      reply([], tr('Dessin animé : je ne reconnais pas les visages dessinés. Le casting du titre montre les personnages et leurs voix.'));
    }
    return;
  }
  try {
    const rec = await import('../faces/recognize');
    const { identify } = await import('../faces/identify');
    const frame = await rec.frameFromJpeg(jpeg);
    const { found, matches } = await identify(frame, await wideCast(p), { morePhotos: (person) => moreOf(person, p) });
    if (S.P !== p) return;
    const named = matches.filter((m) => m.person).length;
    const W = frame.width;
    const H = frame.height;
    reply(
      matches.map((m) => ({
        x: m.box.x / W, y: m.box.y / H, w: m.box.width / W, h: m.box.height / H,
        name: m.person ? m.person.name + (m.likely && m.candidates[0] ? ' · ' + m.candidates[0].likeness + ' %' : '') : '',
        role: m.person && m.person.role ? tr('dans le rôle de {role}', { role: m.person.role }) : '',
        personId: m.person ? String(m.person.id) : '',
      })),
      !found.length ? tr('Aucun visage assez net sur cette image.')
        : !named ? tr('Je ne reconnais personne du casting avec certitude.')
          : tn(named, '{n} acteur reconnu', '{n} acteurs reconnus'),
    );
  } catch (_) {
    reply([], tr('La reconnaissance n’est pas disponible ici.'));
  }
}

export function onNativeWhoPerson(d: { id?: string | number } | null): void {
  if (d && d.id) location.hash = '#/person/' + d.id;
}

export function onNativeWhoCast() {
  const p = S.P;
  if (p && p.req && p.req.key) location.hash = '#/' + p.req.key.replace(':', '/');
}
