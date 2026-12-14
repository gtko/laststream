/* « Qui est à l'écran ? » (LAST-1692) côté session : disponibilité du bouton, ouverture du calque, fermeture du lecteur. */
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

/** Interface du lecteur : posée à l'ouverture, avant toute pause. */
const ui = (): PlayerUI => S.ui as PlayerUI;
/** Personne du casting TMDB (crédits d'un épisode, casting agrégé d'une série). */
interface TmdbCredit { id: number; name?: string; character?: string; profile_path?: string | null; total_episode_count?: number; roles?: Array<{ character: string }> }
/** Image TMDB d'une personne : portrait, ou image d'un titre où elle est identifiée. */
interface TmdbImage { file_path: string; vote_count?: number; image_type?: string; media_type?: string; media?: { id: number } }
/** Image en pause envoyée par le lecteur natif Android. */
interface NativeFrame { id?: number | string; jpeg?: unknown }
/** Visage renvoyé au lecteur natif, en fractions de l'image. */
interface NativeFace { x: number; y: number; w: number; h: number; name: string; role: string; personId: string }

/** Casting complet du titre : celui de la fiche ouverte, sinon celui chargé au lancement (lecture depuis l'accueil, « Reprendre »…). */
export function playerCast(p: PlayerSession | null | undefined): CastPerson[] {
  const m = p && p.model;
  if (m && Array.isArray(m.cast) && m.cast.length) return m.cast as unknown as CastPerson[]; // fiche : { id, name, role, photo }
  return p && Array.isArray(p.whoCast) ? p.whoCast : [];
}

/** Mention de doublage dans un rôle TMDB : « Aang (voice) », « (voix) », « (voz) »… */
const VOICE_ROLE = /[([](?:voice|voix|voz|voce|stimme)\b/i;
/** Genre « Animation » de TMDB (films et séries). */
const ANIMATION_GENRE = 16;
/**
 * Titres tournés avec de vrais acteurs que TMDB range pourtant en Animation (effets numériques d'un studio d'animation) :
 * leurs visages se comparent au casting comme pour tout film. Tears of Steel (Blender) est le film libre de la démo.
 */
const LIVE_ACTION: ReadonlySet<string> = new Set(['movie:133701']);

/**
 * Titre d'animation (LAST-1719) : genre Animation sur TMDB, ou casting fait surtout de voix (genre inconnu). Les visages
 * dessinés ne ressemblent pas aux photos des comédiens de doublage : pas de comparaison de visages pour ces titres.
 */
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

/** Casting du titre avec photo : la reconnaissance ne compare qu'à ces personnes. */
function castOf(p: PlayerSession): CastPerson[] {
  return playerCast(p).filter((c) => c && c.photo && c.id != null);
}

/**
 * Lecture lancée sans passer par la fiche : le lecteur n'a pas de casting, le bouton resterait caché. Charge la fiche du titre
 * (en cache si elle a déjà été vue), puis réaffiche le bouton : web et coque PC, et bouton du lecteur natif Android.
 */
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

/**
 * Casting illustré à comparer : condition commune à tous les lecteurs (le natif Android affiche son propre bouton). Mode TV
 * compris (Android TV, TV LG, interface TV forcée) : la TV avait été écartée a priori comme trop lente, jamais mesurée ; le
 * calque se pilote à la télécommande (flèches entre les visages, OK, Retour) et l'analyse s'arrête seule au-delà de 45 s.
 */
export function whoOffered(p: PlayerSession | null | undefined): boolean {
  return !!p && castOf(p).length > 0;
}

/** Lecteur web, AVPlayer, et mpv (coque PC, application Android) quand l'hôte sait rendre l'image affichée. */
export function whoAvailable(p: PlayerSession | null | undefined): boolean {
  if (!p || !p.engine || !whoOffered(p)) return false;
  return p.engine.kind === 'html' || p.engine.kind === 'av' || (p.engine.kind === 'mpv' && shellHasFrames());
}

// ---------- Casting à comparer ----------

/** Personnes comparées au plus : au-delà, l'analyse s'allonge sans gagner grand-chose. */
const MAX_PEOPLE = 40;

const personOf = (c: TmdbCredit, role: string | undefined): CastPerson => ({ id: c.id, name: c.name || '', role: role || '', photo: IMG('w185', c.profile_path) });

/** Nom écrit dans un autre alphabet que le latin (devanagari, kanji, cyrillique…). */
const NOT_LATIN = /[^\u0000-\u024F\u1E00-\u1EFF\s.'’·-]/;

/**
 * TMDB donne parfois le nom d'un acteur dans son alphabet d'origine (विद्युत जामवाल, 後藤洋央紀) : on prend alors sa première
 * forme latine parmi ses autres noms (also_known_as). Garde le nom d'origine si TMDB n'en a pas.
 */
async function latinNames(people: CastPerson[]): Promise<CastPerson[]> {
  await Promise.all(people.filter((x) => NOT_LATIN.test(x.name)).map(async (x) => {
    const r = await tmdb<{ also_known_as?: unknown[] }>('person/' + x.id).catch(() => null);
    const alt = r && Array.isArray(r.also_known_as) ? r.also_known_as.find((n): n is string => typeof n === 'string' && !!n.trim() && !NOT_LATIN.test(n)) : null;
    if (alt) x.name = alt.trim();
  }));
  return people;
}

/**
 * Casting élargi pour une série : acteurs et invités de l'épisode en cours (souvent absents du casting principal), puis
 * casting de toutes les saisons (par nombre d'épisodes). Film : son casting. Une fois par lecture et par épisode.
 */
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

/**
 * Autres images d'un acteur (TMDB) pour les visages incertains : ses portraits les mieux notés (d'autres angles), et les
 * images du titre en cours où il est identifié (son maquillage, sa coiffure, la lumière du film).
 */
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

/** Autres images d'un acteur, demandées une fois par lecture (préparation pendant la lecture puis pause). */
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

/** Images TMDB du titre où le comédien est identifié : en dessin animé, elles montrent son personnage (LAST-1719). */
const stillsOf = (p: PlayerSession) => (person: CastPerson): Promise<string[]> => moreOf(person, p).then((m) => m.stills || []);

/** Personnages dessinés ou numériques préparés pendant la lecture (wiki, AniList, images du titre ; LAST-1719). */
function warmCharacters(p: PlayerSession): Promise<void> {
  return import('./whoChars').then((w) => w.warmChars(p, wideCast(p), isAnimated(p), stillsOf(p), () => S.P === p, tmdb));
}

/** Premiers rôles préparés avec toutes leurs images (portraits, images du titre) : ceux que la pause comparera d'abord. */
const WARM_RICH = 12;

/**
 * Préparation pendant la lecture (LAST-1721) : portraits de tout le casting, puis autres portraits et images du titre des
 * premiers rôles. Reprise à chaque relance de la lecture si elle s'était arrêtée (onglet caché) : déjà calculé = instantané.
 */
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

/**
 * Préparation de la pause : dessin animé, seulement les personnages (pas de visages à comparer aux doubleurs) ; sinon les
 * portraits du casting, puis les personnages numériques du wiki (la Chose…), une fois les visages prêts.
 */
function warmAll(p: PlayerSession): Promise<void> {
  const chars = (): Promise<void> => warmCharacters(p).catch(() => {});
  return isAnimated(p) ? chars() : warmWho(p).then(chars, chars);
}

/** Relance de la préparation, au plus une fois par minute. */
const REWARM_MS = 60000;

// ---------- Analyse automatique à la pause ----------

/** Réglage « Analyser à la pause » (Réglages du lecteur), activé par défaut. */
const WHO_AUTO_KEY = 'laststream.player.whoAuto';
/**
 * Pause tenue au moins ce temps avant de lancer l'analyse : une pause éclair ne lance rien. Court (LAST-1732) : le tracé
 * des visages doit apparaître presque aussitôt la pause faite.
 */
const AUTO_DELAY_MS = 300;
let autoTimer: ReturnType<typeof setTimeout> | 0 = 0;
/** Position de la pause pour laquelle l'analyse est programmée. */
let autoAt: number | null = null;
/** Position où le calque a été fermé à la main : pas de réouverture automatique sur la même image. */
let dismissedAt: number | null = null;

/** Activé par défaut, sauf sur un appareil modeste (lowEnd.ts) : la reconnaissance s'y lance au bouton seulement. */
export const whoAutoEnabled = () => { const v = storeGet(WHO_AUTO_KEY); return v === null || v === undefined || v === '' ? !lowEndDevice() : v !== '0'; };
export function toggleWhoAuto() { storeSet(WHO_AUTO_KEY, whoAutoEnabled() ? '0' : '1'); }

/** Appelé à chaque changement d'état du moteur : programme l'analyse après une seconde de pause sur une nouvelle image. */
export function whoOnState(engine: PlayerEngine): void {
  const p = S.P;
  if (!p || p.engine !== engine || engine.kind === 'native') return;
  const st = engine.state();
  if (!st.paused) { clearTimeout(autoTimer); autoTimer = 0; dismissedAt = null; preloadWho(p); return; }
  // Saut pendant la pause (barre glissée, ±10 s) : on attend que la position se pose avant d'analyser.
  if (autoTimer && autoAt !== null && Math.abs(st.time - autoAt) > 0.5) { clearTimeout(autoTimer); autoTimer = 0; }
  // Calque encore ouvert : il peut se fermer juste après (saut pendant la pause) ; le minuteur revérifie à l'échéance.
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

/** Préchargement des modèles quelques secondes après le début de la lecture, pour que la première pause soit prête. */
const PRELOAD_DELAY_MS = 8000;

/**
 * Reconnaissance possible ici : les modèles (~25 Mo, gardés en cache par le navigateur) se chargent en arrière-plan à
 * chaque lecture, que l'analyse à la pause soit activée ou non (bouton à la main). Puis les empreintes des portraits
 * TMDB du casting sont calculées tranquillement, en mémoire seulement (LAST-1709) : la pause n'a plus qu'à chercher les
 * visages de l'image. L'image du film, elle, n'est analysée qu'à la pause.
 */
function preloadWho(p: PlayerSession): void {
  if (p.whoPreload) {
    // Préparation déjà lancée : reprise si elle a pu s'arrêter (onglet caché), sans la relancer à chaque évènement.
    if (p.whoWarmAt && Date.now() - p.whoWarmAt > REWARM_MS && !document.hidden) {
      p.whoWarmAt = Date.now();
      void warmAll(p);
    }
    return;
  }
  // Appareil modeste : modèles et empreintes chargés pendant la lecture faisaient tuer le rendu de la WebView.
  if (!whoAvailable(p) || lowEndDevice()) return;
  p.whoPreload = setTimeout(() => {
    if (S.P !== p || document.hidden) { p.whoPreload = 0; return; }
    S.whoUsed = true;
    p.whoWarmAt = Date.now();
    void warmAll(p);
  }, PRELOAD_DELAY_MS);
}

/** Position de l'image analysée par le calque ouvert (mpv) : un saut pendant la pause le referme, et l'analyse repart. */
let whoFrameTime: number | null = null;

/** Moteurs déjà suivis : la reprise de lecture referme le calque (un seul écouteur par moteur, il n'y a pas de off). */
const watched = new WeakSet<PlayerEngine>();

/** Image de mpv : rendue par la coque, affichée sous la page dans tout le lecteur, proportions gardées. */
/** AVPlayer (secours web, iPhone) : l'image vient de sa surface, placée où AVPlayer l'a posée. */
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

/** Reprise, ou saut pendant la pause : l'image analysée n'est plus à l'écran, le calque se ferme (moteurs sans <video>). */
function watchEngine(engine: PlayerEngine): void {
  if (!watched.has(engine)) {
    watched.add(engine);
    engine.on('state', () => {
      if (!isWhoOpen() || !S.P || S.P.engine !== engine) return;
      const st = engine.state();
      // Reprise, ou saut pendant la pause (barre de progression, ±10 s) : l'image n'est plus celle analysée. On compare à
      // la position de l'image analysée : la première version comparait au relevé précédent et ratait le premier saut.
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

/** Touche pendant que le calque est ouvert : flèches, OK et Retour lui reviennent (voir whoView). */
export function whoKey(e: KeyboardEvent): boolean {
  return !!(S.who && S.who.open && S.who.key(e));
}

/**
 * Bouton Retour d'Android (Android TV) pendant le calque affiché : il y recule d'un cran, comme la touche Retour du clavier,
 * au lieu de masquer les commandes ou de quitter le lecteur. Faux si le calque n'est pas affiché.
 */
export function whoBack(): boolean {
  return isWhoOpen() && whoKey(new KeyboardEvent('keydown', { key: 'GoBack' }));
}

export async function toggleWho(): Promise<void> {
  const p = S.P;
  if (!p || !whoAvailable(p)) return;
  if (isWhoOpen()) { closeWho(); return; }
  // On analyse l'image figée : pause d'abord (le calque se ferme à la reprise).
  const e = p.engine as PlayerEngine; // whoAvailable : moteur posé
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
    // Choix fait à la main : ce visage du film sert de référence aux pauses suivantes (mémoire, oubliée à la fermeture).
    learn: (person, prints) => {
      // Personnage choisi à la main (repli) : retenu pour le reste du film ; sinon visage d'acteur.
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
      // Fermé à la main, ou fermé seul faute de visage : pas de nouvelle analyse de la même image (sinon, à chaque
      // évènement du lecteur en pause, le calque se rouvrirait et se refermerait en boucle).
      dismissedAt = at;
      if (S.who && !S.who.open) S.who = null;
    },
  });
}

/** Langue de la réponse de l'IA : celle de l'interface, au format accepté par le serveur (fr, fr-FR). */
function aiLanguage() {
  const raw = String(getLocale() || 'fr').replace('_', '-');
  const [l, r] = raw.split('-');
  return r && /^[a-zA-Z]{2}$/.test(r) ? l.toLowerCase() + '-' + r.toUpperCase() : l.toLowerCase().slice(0, 2);
}

/**
 * « Demander à l'IA » (LAST-1733) : titre, instant, casting et ce que l'app a vu partent avec l'image réduite ; le portrait
 * de l'acteur retenu revient en adresse TMDB complète.
 */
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

/** Résumé d'un titre pour la fenêtre posée sur le film en pause (LAST-1718) : modèle de fiche, partagé avec la page du titre. */
async function previewOf(w: Work) {
  const m = await fetchFull(w.type, w.id);
  return {
    name: m.name, year: m.year, tagline: m.tagline, overview: m.overview, genres: m.genres, minutes: m.minutes,
    seasons: m.nSeasons, vote: m.vote, cert: m.cert || '', poster: IMG('w342', m.posterPath), backdrop: IMG('w1280', m.backdropPath),
  };
}

/** Fiche complète d'un titre de la filmographie : le lecteur passe en vignette, la lecture reste à reprendre. */
function openTitle(key: string): void {
  if (!key) return;
  closeWho();
  if (!minimizePlayer()) closePlayer();
  location.hash = '#/' + key.replace(':', '/');
}

/** Page complète d'un acteur : le lecteur passe en vignette (ou se ferme si la vignette n'existe pas ici). */
export function openPerson(id: string): void {
  if (!id) return;
  closeWho();
  if (!minimizePlayer()) closePlayer();
  location.hash = '#/person/' + id;
}

/** Fermeture du lecteur : calque retiré et empreintes du casting oubliées (rien ne survit à la lecture). */
export function forgetWho() {
  closeWho();
  // Le moteur n'est importé que s'il a servi : sinon, rien à oublier et rien à charger.
  if (S.whoUsed) {
    void import('../faces/recognize').then((m) => m.forget()).catch(() => {});
    void import('../faces/characters').then((m) => m.forgetChars()).catch(() => {});
  }
}

// ---------- Lecteur natif Android : le natif prend l'image et dessine, la page reconnaît ----------

/** Image en pause envoyée par le natif : reconnaissance sur l'appareil, réponse en fractions de l'image. */
export async function onNativeWhoFrame(engine: PlayerEngine, d: NativeFrame | null): Promise<void> {
  const p = S.P;
  if (!p || p.engine !== engine || !d || typeof d.jpeg !== 'string') return;
  S.whoUsed = true;
  unlockFeature('qui-ecran');
  const jpeg = d.jpeg;
  const reply = (faces: NativeFace[], message: string) => (engine as NativeEngine).whoResult({ id: Number(d.id) || 0, faces, message });
  if (isAnimated(p)) {
    // Dessin animé : têtes comparées aux personnages (LAST-1719), jamais aux photos des doubleurs.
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
        // Nom probable sans être sûr : son score à côté, comme sur le web.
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

/** Étiquette touchée dans le natif (déjà en vignette) : filmographie. */
export function onNativeWhoPerson(d: { id?: string | number } | null): void {
  if (d && d.id) location.hash = '#/person/' + d.id;
}

/** « Voir tout le casting » dans le natif (déjà en vignette) : fiche du titre, avec son casting. */
export function onNativeWhoCast() {
  const p = S.P;
  if (p && p.req && p.req.key) location.hash = '#/' + p.req.key.replace(':', '/');
}
