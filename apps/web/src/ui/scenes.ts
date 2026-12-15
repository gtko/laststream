/* Espace « Scènes cultes » (#/scenes, LAST-1728) : carrousel des 10 scènes du jour, rangées par humeur, fenêtre d'une
 * scène. Une scène se lit dans le lecteur depuis les sources de l'utilisateur, de 25 s avant la réplique à 35 s après,
 * puis se met en pause : Lecture continue le film (« reprendre après la scène »). Page chargée à la demande, absente du
 * profil enfant. Navigation à la télécommande : groupes [data-nav] (events.js), flèches du carrousel, Retour ferme. */
import '../styles/scenes.css';
import {
  DAILY_COUNT, SCENES, dailyPick, dayKey, locateScene, markSceneSeen, officialClips, resolveScene, sceneLine, sceneSpan, sceneWindow, scenesOfMood, seenScenes,
  type SceneDef, type SceneFilm, type SceneMood,
} from '../data/scenes';
import { playRequestOf } from '../data/watchWith';
import { userStore } from '../data/userStore';
import { playBest } from '../player/sessionLoader';
import { register, toItem } from './catalog';
import { IMG } from './constants';
import { detailEl as detailNode, toast } from './dom';
import { teardownFiche } from './fiche';
import { topBar } from './fragments';
import { ICON } from './icons';
import { laterButtonHTML } from './library';
import { ytSrc } from './preview';
import { startScenePreview, type PreviewHandle, type SceneFind } from './scenePreview';
import { closeReel, openReel, reelOpen } from './sceneReel';
import { SCENE_SEARCH_STOP } from '../player/sceneRefine';
import { state as appState } from './state';
import { esc } from './util';
import { getLocale, t } from '../i18n';

const detailEl = detailNode as HTMLElement;
const state = appState as { kind?: string };

/** Lancement de la lecture (remplaçable dans les tests, où le lecteur ne s'ouvre pas). */
export const sceneDeps: {
  play: (request: NonNullable<ReturnType<typeof playRequestOf>>, opener: HTMLElement | null, opts: Record<string, unknown>) => unknown;
  preview: typeof startScenePreview;
} = {
  play: (request, opener, opts) => playBest(request, opener, opts),
  preview: startScenePreview,
};

/** Durée d'affichage d'une scène du carrousel. */
const SLIDE_MS = 8000;

interface MoodRow { mood: SceneMood | 'fr'; title: string; hint: string }
const ROWS: readonly MoodRow[] = [
  { mood: 'rire', title: t('Pour rire'), hint: t('Les répliques qu’on cite encore au dîner') },
  { mood: 'frissons', title: t('Frissons'), hint: t('Le moment où tout bascule') },
  { mood: 'epique', title: t('Moments épiques'), hint: t('À regarder avec le son à fond') },
  { mood: 'emotion', title: t('Émotion'), hint: t('Garde les mouchoirs à portée') },
  { mood: 'action', title: t('Action'), hint: t('Courts, nerveux, inoubliables') },
  { mood: 'fr', title: t('Cinéma français'), hint: t('Les classiques d’ici') },
];
const MOOD_PILLS: ReadonlyArray<readonly [string, string]> = [['', t('Tout')], ['rire', t('Rire')], ['frissons', t('Frissons')], ['epique', t('Épique')], ['emotion', t('Émotion')], ['action', t('Action')], ['fr', t('Cinéma français')]];

interface Carousel { films: SceneFilm[]; index: number; timer: number; paused: boolean; held: boolean }
let token = 0;
let mood = '';
let car: Carousel | null = null;
/** État de la lecture dans la fenêtre : attente du moment ou de la source, lecture, fin de la scène, impossible ici. */
type InlinePhase = 'wait' | 'playing' | 'ended' | 'failed';
/** Fenêtre de scène ouverte : la scène, son moment (undefined tant qu'on le cherche), l'élément qui l'a ouverte, la lecture intégrée. */
interface OpenScene {
  film: SceneFilm;
  at: number | null | undefined;
  clips: string[];
  opener: HTMLElement | null;
  preview: PreviewHandle | null;
  phase: InlinePhase;
  note: string;
  /** Moment retrouvé dans la copie de la fenêtre (calé sur elle seule) : le plein écran le revérifie dans la sienne. */
  copyAt?: boolean;
}
let open: OpenScene | null = null;
const filmsById = new Map<string, SceneFilm>();

const now = () => Date.now();
const seed = () => dayKey(now()) + ':' + (userStore.currentProfile().id || 'local');
const line = (def: SceneDef) => sceneLine(def, getLocale());
const keyOf = (f: SceneFilm) => 'movie:' + f.tmdbId;
const watched = (f: SceneFilm) => { try { return userStore.isWatched(keyOf(f)); } catch { return false; } };
const reduceMotion = () => { try { return matchMedia('(prefers-reduced-motion: reduce)').matches; } catch { return false; } };

export function teardownScenes(): void {
  token++;
  stopPeek();
  stopCarousel();
  closeReel(false);
  closeScene(false);
}

/** Point d'entrée du routeur. `id` (#/scenes/<id>, rangée de l'accueil) : la fenêtre de cette scène s'ouvre d'emblée. */
export function showScenes(id = ''): void {
  teardownScenes();
  teardownFiche();
  state.kind = 'scenes';
  document.title = t('Scènes cultes · Laststream');
  // eslint-disable-next-line laststream/no-html-sink -- gabarit local : textes traduits, rien de dynamique
  detailEl.innerHTML = topBar(false) +
    '<article class="sc-page" aria-labelledby="sc-title"><h1 class="sr-only" id="sc-title" tabindex="-1">' + t('Scènes cultes') + '</h1>' +
    '<section class="sc-car" id="sc-car" aria-roledescription="' + t('carrousel') + '" aria-label="' + t('Les 10 scènes du jour') + '"><div class="sc-slide sk" aria-busy="true"></div></section>' +
    '<div class="sc-moods">' + moodPills() + '</div><div id="sc-rows" class="sc-rows"></div></article>' +
    '<div class="sc-ov" id="sc-ov" hidden></div>';
  detailEl.querySelector<HTMLElement>('#sc-title')?.focus({ preventScroll: true });
  const my = token;
  void loadCarousel(my);
  void paintRows(my);
  if (id) void openById(id, my);
}

/** Ouvre la fenêtre d'une scène du catalogue désignée par l'adresse (identifiant inconnu ou fiche introuvable : la page seule). */
async function openById(id: string, my: number): Promise<void> {
  const def = SCENES.find((s) => s.id === id);
  const film = def ? await resolveAll([def]) : [];
  if (my === token && film.length) openScene(id, null);
}

function moodPills(): string {
  return '<div class="pills" role="group" aria-label="' + t('Humeur') + '" data-nav>' +
    MOOD_PILLS.map(([v, l]) => '<button type="button" class="pill" data-scmood="' + esc(v) + '" aria-pressed="' + String(v === mood) + '">' + esc(l) + '</button>').join('') + '</div>';
}

/** Fiches TMDB des scènes, dans l'ordre ; les scènes non résolues sont écartées. */
async function resolveAll(defs: readonly SceneDef[]): Promise<SceneFilm[]> {
  const list = await Promise.all(defs.map((d) => resolveScene(d).catch(() => null)));
  const out = list.filter((f): f is SceneFilm => !!f);
  for (const f of out) {
    filmsById.set(f.def.id, f);
    register(toItem({ id: f.tmdbId, title: f.title, poster_path: f.posterPath, backdrop_path: f.backdropPath, release_date: f.year, overview: f.overview }, 'movie'));
  }
  return out;
}

// ---------- Carrousel des 10 du jour ----------

async function loadCarousel(my: number): Promise<void> {
  const films = await resolveAll(dailyPick(SCENES, seed(), seenScenes(now()), DAILY_COUNT));
  const host = detailEl.querySelector('#sc-car');
  if (my !== token || !host) return;
  if (!films.length) {
    // eslint-disable-next-line laststream/no-html-sink -- texte traduit
    host.innerHTML = '<p class="sc-empty">' + t('Les scènes du jour n’ont pas pu être chargées. Vérifie ta connexion, puis rouvre la page.') + '</p>';
    return;
  }
  car = { films, index: 0, timer: 0, paused: reduceMotion(), held: false };
  paintSlide();
  host.addEventListener('pointerenter', () => hold(true));
  host.addEventListener('pointerleave', () => hold(false));
  host.addEventListener('focusin', (e) => {
    hold(true);
    // Clavier / télécommande : la vignette qui prend le focus montre sa scène (la souris, elle, clique).
    const th = e.target instanceof HTMLElement ? e.target.closest<HTMLElement>('[data-scslide]') : null;
    if (th && car && document.documentElement.dataset.input === 'kbd' && Number(th.dataset.scslide) !== car.index) step(0, Number(th.dataset.scslide));
  });
  host.addEventListener('focusout', (e) => { if (!host.contains((e as FocusEvent).relatedTarget as Node | null)) hold(false); });
  const first = films[0];
  if (first) void locateScene(first).catch(() => null); // le moment de la première scène se cherche déjà
}

function slideHTML(c: Carousel): string {
  const f = c.films[c.index];
  if (!f) return '';
  const bg = IMG('w1280', f.backdropPath);
  // Vignettes numérotées des 10 scènes (vraies cibles à la télécommande : la vignette focalisée montre sa scène).
  const thumbs = c.films.map((g, i) => {
    const th = IMG('w300', g.backdropPath);
    return '<button type="button" class="sc-th' + (i === c.index ? ' is-now' : '') + '" data-scslide="' + i + '" aria-label="' +
      esc(t('Scène {n} : {title}', { n: i + 1, title: g.title })) + '"' + (i === c.index ? ' aria-current="true"' : '') + '>' +
      (th ? '<img src="' + esc(th) + '" alt="" loading="lazy" decoding="async">' : '') + '<span class="sc-th-n" aria-hidden="true">' + (i + 1) + '</span>' +
      (i === c.index ? '<i class="sc-th-bar" aria-hidden="true"><b style="animation-duration:' + SLIDE_MS + 'ms"></b></i>' : '') + '</button>';
  }).join('');
  return '<div class="sc-slide' + (c.paused || c.held ? ' is-paused' : '') + '">' +
    (bg ? '<img class="sc-slide-bg" src="' + esc(bg) + '" alt="" decoding="async">' : '') + '<div class="sc-shade" aria-hidden="true"></div>' +
    '<div class="sc-slide-in"><p class="sc-kick">' + esc(t('Scènes cultes')) + ' · ' + esc(t('Scène du jour {n} sur {total}', { n: c.index + 1, total: c.films.length })) + '</p>' +
    '<h2 class="sc-quote">« ' + esc(line(f.def)) + ' »</h2><p class="sc-meta">' + esc(f.title) + (f.year ? ' · ' + esc(f.year) : '') + '</p>' +
    '<div class="sc-acts" data-nav><button type="button" class="btn btn-primary" data-screel="day" data-scid="' + esc(f.def.id) + '">' + ICON.play + t('Voir la scène') + '</button>' +
    '<button type="button" class="btn btn-ghost" data-scplay="here" data-scid="' + esc(f.def.id) + '">' + t('Regarder le film depuis ici') + '</button>' +
    laterButtonHTML(keyOf(f)) + '</div></div>' +
    '<div class="sc-strip"><div class="sc-thumbs" data-nav>' + thumbs + '</div><div class="sc-ctl"><button type="button" class="sc-arrow" data-scnav="-1" aria-label="' + t('Scène précédente') + '">' + ICON.chev + '</button>' +
    '<span class="sc-count">' + (c.index + 1) + ' / ' + c.films.length + '</span>' +
    '<button type="button" class="sc-arrow sc-pause" data-scpause aria-pressed="' + String(c.paused) + '" aria-label="' + (c.paused ? t('Reprendre le défilement') : t('Mettre le défilement en pause')) + '">' + (c.paused ? ICON.play : '❚❚') + '</button>' +
    '<button type="button" class="sc-arrow" data-scnav="1" aria-label="' + t('Scène suivante') + '">' + ICON.chev + '</button></div></div></div>';
}

function paintSlide(): void {
  const host = detailEl.querySelector('#sc-car');
  if (!car || !host) return;
  const focusIn = host.contains(document.activeElement);
  const sel = focusIn && document.activeElement instanceof HTMLElement ? focusSelector(document.activeElement) : '';
  // eslint-disable-next-line laststream/no-html-sink -- textes TMDB et du catalogue échappés par esc (slideHTML)
  host.innerHTML = slideHTML(car);
  if (sel) host.querySelector<HTMLElement>(sel)?.focus({ preventScroll: true });
  arm();
}

/** Sélecteur du bouton qui a le focus, pour le retrouver après le redessin d'une scène. */
function focusSelector(el: HTMLElement): string {
  if (el.dataset.scnav) return '[data-scnav="' + el.dataset.scnav + '"]';
  if (el.dataset.scslide) return '[data-scslide="' + el.dataset.scslide + '"]';
  if (el.hasAttribute('data-scpause')) return '[data-scpause]';
  if (el.dataset.scplay) return '[data-scplay]';
  if (el.dataset.screel) return '[data-screel]';
  if (el.hasAttribute('data-later')) return '[data-later]';
  return '[data-scopen]';
}

function arm(): void {
  if (!car) return;
  clearTimeout(car.timer);
  if (car.paused || car.held || open || reelOpen()) return;
  const my = token;
  car.timer = window.setTimeout(() => { if (my === token) step(1); }, SLIDE_MS);
}

function hold(on: boolean): void {
  if (!car || car.held === on) return;
  car.held = on;
  detailEl.querySelector('.sc-slide')?.classList.toggle('is-paused', on || car.paused);
  arm();
}

function step(delta: number, to?: number): void {
  if (!car) return;
  const n = car.films.length;
  car.index = to ?? (car.index + delta + n) % n;
  paintSlide();
  const f = car.films[car.index];
  if (f) void locateScene(f).catch(() => null);
}

function stopCarousel(): void {
  if (car) clearTimeout(car.timer);
  car = null;
}

// ---------- Rangées ----------

function rowDefs(row: MoodRow): SceneDef[] {
  if (row.mood === 'fr') return SCENES.filter((s) => !!s.en);
  return scenesOfMood(SCENES, row.mood, seed());
}

function cardHTML(f: SceneFilm): string {
  const spoil = !!f.def.spoiler && !watched(f);
  const img = IMG('w780', f.backdropPath);
  return '<button type="button" class="sc-card' + (spoil ? ' is-spoil' : '') + '" data-scopen="' + esc(f.def.id) + '" aria-label="' +
    esc((spoil ? t('Révélation') + ', ' : '« ' + line(f.def) + ' », ') + f.title) + '">' +
    '<span class="sc-thumb">' + (img ? '<img src="' + esc(img) + '" alt="" loading="lazy" decoding="async">' : '') +
    '<q class="sc-card-q">' + esc(line(f.def)) + '</q>' + (spoil ? '<span class="sc-spoil-tag">' + t('Révélation, à voir après le film') + '</span>' : '') + '</span>' +
    '<span class="sc-card-t">' + esc(f.title) + '</span><span class="sc-card-m">' + esc(f.year) + '</span></button>';
}

async function paintRows(my: number): Promise<void> {
  const host = detailEl.querySelector('#sc-rows');
  if (!host) return;
  stopPeek();
  const rows = ROWS.filter((r) => !mood || r.mood === mood);
  // eslint-disable-next-line laststream/no-html-sink -- textes traduits, identifiants fixes
  host.innerHTML = rows.map((r) => '<section class="sc-row' + (mood ? ' is-grid' : '') + '" aria-labelledby="sc-h-' + r.mood + '"><h2 class="row-title" id="sc-h-' + r.mood + '">' + esc(r.title) +
    ' <small>' + esc(r.hint) + '</small><button type="button" class="sc-all" data-screel="' + r.mood + '">' + ICON.play + t('Tout enchaîner') + '</button></h2><div class="sc-track" id="sc-tr-' + r.mood + '" data-nav>' + '<span class="sk sc-card-sk"></span>'.repeat(4) + '</div></section>').join('');
  await Promise.all(rows.map(async (r) => {
    const films = await resolveAll(rowDefs(r));
    const track = host.querySelector('#sc-tr-' + r.mood);
    if (my !== token || !track) return;
    // eslint-disable-next-line laststream/no-html-sink -- textes TMDB et du catalogue échappés par esc (cardHTML)
    track.innerHTML = films.length ? films.map(cardHTML).join('') : '<p class="sc-empty">' + t('Aucune scène pour le moment.') + '</p>';
    // Rien à enchaîner dans une rangée vide (ou faite seulement de révélations) : pas de bouton « Tout enchaîner ».
    if (!films.some((f) => !f.def.spoiler || watched(f))) track.closest('.sc-row')?.querySelector('.sc-all')?.remove();
  }));
}

// ---------- Fenêtre d'une scène ----------

function statusText(at: number | null | undefined): string {
  if (at === undefined) return t('Je cherche le moment exact dans les sous-titres…');
  if (at === null) return t('Pas dans les sous-titres en ligne : je cherche la réplique dans la copie disponible.');
  const m = Math.floor(at / 60);
  return t('Réplique retrouvée à {time}.', { time: Math.floor(m / 60) + ' h ' + String(m % 60).padStart(2, '0') });
}

function nextFor(f: SceneFilm): SceneFilm[] {
  const m = f.def.moods[0];
  if (!m) return [];
  return scenesOfMood(SCENES, m, seed()).filter((d) => d.id !== f.def.id && filmsById.has(d.id)).slice(0, 3).map((d) => filmsById.get(d.id) as SceneFilm);
}

function mediaHTML(f: SceneFilm, clip: string): string {
  if (clip) {
    const src = ytSrc(clip, 'autoplay=1&controls=1&rel=0&modestbranding=1&playsinline=1&cc_load_policy=0&iv_load_policy=3&origin=' + encodeURIComponent(location.origin));
    return '<iframe class="sc-ov-yt" title="' + t('Extrait officiel') + '" allow="autoplay; encrypted-media; fullscreen" allowfullscreen src="' + esc(src) + '"></iframe>';
  }
  const bg = IMG('w1280', f.backdropPath);
  return (bg ? '<img class="sc-ov-bg" src="' + esc(bg) + '" alt="" decoding="async">' : '') + '<blockquote class="sc-ov-q">« ' + esc(line(f.def)) + ' »</blockquote>' +
    '<div class="sc-ov-live" id="sc-ov-live"></div>';
}

/** Couche de la zone image selon la lecture intégrée : attente, commandes pendant la lecture, fin de la scène, message d'échec. */
function liveHTML(o: OpenScene): string {
  const id = esc(o.film.def.id);
  if (o.phase === 'wait') return '<p class="sc-live-wait" role="status"><span class="sc-spin" aria-hidden="true"></span>' + esc(o.note || t('Je prépare la scène…')) + '</p>';
  if (o.phase === 'failed') return o.note ? '<p class="sc-live-note" role="status">' + esc(o.note) + '</p>' : '';
  if (o.phase === 'ended') {
    return '<div class="sc-live-end" data-nav><p>' + t('Fin de la scène') + '</p>' +
      '<button type="button" class="btn btn-primary" data-scplay="continue" data-scid="' + id + '">' + ICON.play + t('Continuer le film') + '</button>' +
      '<button type="button" class="btn btn-ghost" data-screplay>' + t('Revoir la scène') + '</button></div>';
  }
  const v = o.preview?.video();
  const muted = !!v && v.muted;
  return '<div class="sc-live-bar" data-nav>' +
    '<button type="button" class="sc-live-btn" data-sctoggle aria-label="' + t('Lecture ou pause') + '">' + (v && v.paused ? ICON.play : ICON.pause) + '</button>' +
    '<button type="button" class="sc-live-btn" data-scmute aria-pressed="' + String(muted) + '" aria-label="' + (muted ? t('Activer le son') : t('Couper le son')) + '">' + (muted ? ICON.mute : ICON.sound) + '</button>' +
    '<span class="sc-live-tag">' + t('1080p légère') + '</span>' +
    '<button type="button" class="sc-live-btn" data-scplay="scene" data-scid="' + id + '" aria-label="' + t('Plein écran') + '">' + ICON.expand + '</button></div>';
}

function actionsHTML(o: OpenScene): string {
  const id = esc(o.film.def.id);
  // Moment encore cherché : boutons inactifs. Introuvable en ligne (null) : le lecteur complet le cherche dans sa copie.
  const dis = o.at === undefined ? ' disabled aria-disabled="true"' : '';
  return '<div class="sc-ov-acts sc-ov-main" data-nav>' +
    '<button type="button" class="btn btn-primary" data-scplay="scene" data-scid="' + id + '"' + dis + '>' + ICON.expand + t('Voir en plein écran') + '</button></div>' +
    '<div class="sc-ov-acts sc-ov-two" data-nav>' +
    '<button type="button" class="btn btn-ghost" data-scplay="here" data-scid="' + id + '"' + dis + '>' + t('Film depuis la scène') + '</button>' +
    '<button type="button" class="btn btn-ghost" data-scplay="start" data-scid="' + id + '">' + t('Film depuis le début') + '</button></div>' +
    '<div class="sc-ov-acts sc-ov-three' + (o.clips.length ? '' : ' no-clip') + '" data-nav>' + laterButtonHTML(keyOf(o.film)) +
    '<button type="button" class="btn btn-ghost" data-open="' + esc(keyOf(o.film)) + '">' + ICON.info + t('Plus d’infos') + '</button>' +
    (o.clips.length ? '<button type="button" class="btn btn-ghost" data-scclip>' + ICON.film + t('Extrait officiel') + '</button>' : '') + '</div>';
}

function sceneHTML(o: OpenScene): string {
  const f = o.film;
  const next = nextFor(f);
  return '<div class="sc-box" role="dialog" aria-modal="true" aria-labelledby="sc-ov-t" tabindex="-1">' +
    '<button type="button" class="sc-x" data-scclose aria-label="' + t('Fermer') + '">' + ICON.close + '</button>' +
    '<div class="sc-ov-media" id="sc-ov-media">' + mediaHTML(f, '') + '</div>' +
    '<div class="sc-ov-side"><h2 class="sc-ov-t" id="sc-ov-t">' + esc(f.title) + '</h2>' +
    '<p class="sc-ov-m">' + esc([f.year, t('scène d’environ 1 min')].filter(Boolean).join(' · ')) + '</p>' +
    '<p class="sc-ov-status" role="status" id="sc-ov-status">' + esc(statusText(o.at)) + '</p>' +
    '<div id="sc-ov-acts">' + actionsHTML(o) + '</div>' +
    '<p class="sc-ov-hint">' + t('Dans la fenêtre, la scène se lit en 1080p légère. En plein écran : la meilleure source, les sous-titres, et le film continue après.') + '</p>' +
    (next.length ? '<h3 class="sc-ov-h">' + t('Dans la même humeur') + '</h3><div class="sc-ov-next" data-nav>' + next.map((n) =>
      '<button type="button" class="sc-next" data-scopen="' + esc(n.def.id) + '"><span class="sc-next-i">' + (n.backdropPath ? '<img src="' + esc(IMG('w300', n.backdropPath)) + '" alt="" loading="lazy">' : '') + '</span>' +
      '<span class="sc-next-t"><b>' + esc(n.title) + '</b><span>' + esc(n.def.spoiler && !watched(n) ? t('Révélation') : '« ' + line(n.def) + ' »') + '</span></span></button>').join('') + '</div>' : '') +
    '</div></div>';
}

function openScene(id: string, opener: HTMLElement | null): void {
  const film = filmsById.get(id);
  const ov = detailEl.querySelector<HTMLElement>('#sc-ov');
  if (!film || !ov) return;
  stopPeek();
  open?.preview?.stop();
  open = { film, at: undefined, clips: [], opener: open ? open.opener : opener, preview: null, phase: 'wait', note: t('Je cherche le moment de la réplique…') };
  // eslint-disable-next-line laststream/no-html-sink -- textes TMDB et du catalogue échappés par esc (sceneHTML)
  ov.innerHTML = sceneHTML(open);
  ov.hidden = false;
  document.documentElement.classList.add('sc-ov-open');
  if (car) clearTimeout(car.timer);
  paintLive();
  // Focus sur la fenêtre elle-même, jamais sur un bouton : un second appui sur Entrée ne doit pas lancer le film complet.
  ov.querySelector<HTMLElement>('.sc-box')?.focus({ preventScroll: true });
  const o = open;
  void locateScene(film).catch(() => null).then((at) => {
    if (open !== o) return;
    o.at = at;
    paintActions();
    startInline(o);
  });
  void officialClips(film, getLocale().slice(0, 2)).then((clips) => { if (open === o && clips.length) { o.clips = clips; paintActions(); } });
}

// ---------- Lecture dans la fenêtre ----------

/** Lance la scène dans la zone image. Moment introuvable en ligne : la réplique est cherchée dans la copie choisie. Jamais
 * de lecteur complet ouvert d'office : un échec laisse un message et les boutons. */
function startInline(o: OpenScene): void {
  o.preview?.stop();
  o.preview = null;
  if (o.at === undefined) { setPhase(o, 'failed', ''); return; }
  const request = playRequestOf({ type: 'movie', tmdbId: o.film.tmdbId, title: o.film.title, imdbId: o.film.def.imdb });
  const media = detailEl.querySelector<HTMLElement>('#sc-ov-media');
  if (!request || !media) { setPhase(o, 'failed', ''); return; }
  const w = typeof o.at === 'number' ? sceneWindow(o.film.def, o.at) : null;
  setPhase(o, 'wait', w ? t('Je cherche une copie 1080p légère…') : t('Je cherche la réplique dans la copie disponible…'));
  o.preview = sceneDeps.preview(media, {
    request: { type: 'movie', id: String(o.film.tmdbId), name: o.film.title, key: keyOf(o.film), imdb: o.film.def.imdb },
    start: w ? w.start : null,
    stop: w ? w.stop : null,
    find: sceneFindOf(o.film),
    onLocated: (at) => { if (open === o) { o.at = at; o.copyAt = true; paintActions(); } },
    onPlaying: () => {
      if (open !== o) return;
      markSceneSeen(o.film.def.id, now());
      setPhase(o, 'playing', '');
      // Entrée met en pause / relance la scène ; le focus restait sur la fenêtre pendant l'attente.
      if (document.activeElement === detailEl.querySelector('.sc-box')) detailEl.querySelector<HTMLElement>('[data-sctoggle]')?.focus({ preventScroll: true });
    },
    onEnd: () => { if (open === o) setPhase(o, 'ended', ''); },
    onFail: (msg) => {
      if (open !== o) return;
      o.preview?.stop();
      o.preview = null;
      setPhase(o, 'failed', msg);
    },
  });
}

/** Réplique à chercher dans une copie (original + traduction) et durée de la scène autour. */
function sceneFindOf(f: SceneFilm): SceneFind {
  return { imdb: f.def.imdb, lines: [f.def.q, f.def.fr ?? f.def.en ?? ''].filter(Boolean), ...sceneSpan(f.def) };
}

function setPhase(o: OpenScene, phase: InlinePhase, note: string): void {
  o.phase = phase;
  o.note = note;
  paintLive();
}

function paintLive(): void {
  const o = open;
  const live = detailEl.querySelector<HTMLElement>('#sc-ov-live');
  const media = detailEl.querySelector<HTMLElement>('#sc-ov-media');
  if (!o || !live || !media) return;
  media.classList.toggle('is-live', o.phase === 'playing' || o.phase === 'ended');
  const had = document.activeElement instanceof HTMLElement && live.contains(document.activeElement) ? focusSelector(document.activeElement) : '';
  // eslint-disable-next-line laststream/no-html-sink -- textes traduits, identifiant échappé par esc (liveHTML)
  live.innerHTML = liveHTML(o);
  if (had) live.querySelector<HTMLElement>(had)?.focus({ preventScroll: true });
}

function toggleInline(): void {
  const v = open?.preview?.video();
  if (!v) return;
  if (v.paused) void v.play().catch(() => undefined);
  else v.pause();
  paintLive();
}

function muteInline(): void {
  const v = open?.preview?.video();
  if (!v) return;
  v.muted = !v.muted;
  paintLive();
}

function replayInline(): void {
  if (open) startInline(open);
}

function paintActions(): void {
  const o = open;
  const host = detailEl.querySelector('#sc-ov-acts');
  if (!o || !host) return;
  const act = document.activeElement instanceof HTMLElement && host.contains(document.activeElement) ? document.activeElement : null;
  const had = act ? (act.dataset.scplay ? '[data-scplay="' + act.dataset.scplay + '"]' : focusSelector(act)) : '';
  // eslint-disable-next-line laststream/no-html-sink -- textes traduits, identifiants échappés par esc (actionsHTML)
  host.innerHTML = actionsHTML(o);
  const status = detailEl.querySelector('#sc-ov-status');
  if (status) status.textContent = statusText(o.at);
  // Le focus reste où il était (jamais déplacé d'office sur « Voir en plein écran ») : Entrée ne lance rien par surprise.
  if (had) host.querySelector<HTMLElement>(had)?.focus({ preventScroll: true });
}

function closeScene(restore = true): void {
  const ov = detailEl.querySelector<HTMLElement>('#sc-ov');
  const opener = open ? open.opener : null;
  open?.preview?.stop();
  open = null;
  document.documentElement.classList.remove('sc-ov-open');
  if (ov) {
    ov.hidden = true;
    ov.replaceChildren();
  }
  if (restore && opener && opener.isConnected) opener.focus({ preventScroll: true });
  arm();
}

function playClip(): void {
  const media = detailEl.querySelector('#sc-ov-media');
  const clip = open ? open.clips[0] : undefined;
  if (!open || !media || !clip) return;
  open.preview?.stop();
  open.preview = null;
  open.phase = 'failed';
  open.note = '';
  // eslint-disable-next-line laststream/no-html-sink -- adresse YouTube construite depuis une clé vérifiée (11 caractères), échappée
  media.innerHTML = mediaHTML(open.film, clip);
}

// ---------- Lecture ----------

/** `given` : position et moment fournis par l'enchaînement plein écran (sinon pris dans la fenêtre ouverte). */
function launch(id: string, mode: string, opener: HTMLElement | null, given?: { pos: number | null; at: number | null }): void {
  const film = filmsById.get(id);
  if (!film) return;
  const request = playRequestOf({ type: 'movie', tmdbId: film.tmdbId, title: film.title, imdbId: film.def.imdb });
  if (!request) return;
  const same = !!open && open.film === film;
  const pos = given ? given.pos : same ? open?.preview?.position() ?? null : null;
  // Moment retrouvé par la fenêtre dans sa copie (introuvable en ligne) : il sert d'estimation au lecteur complet.
  const known = given ? given.at : same && typeof open?.at === 'number' ? open.at : null;
  void (known !== null ? Promise.resolve(known) : locateScene(film).catch(() => null)).then((at) => {
    const opts = playOpts(film, mode, at, pos);
    if (!opts) return;
    markSceneSeen(film.def.id, now());
    closeScene(false);
    Promise.resolve(sceneDeps.play(request, opener, opts)).catch(() => toast(t('Impossible de lancer la lecture.')));
  });
}

/** Options du lecteur complet. `pos` : position de la lecture dans la fenêtre (le plein écran reprend là où elle en est).
 * Moment inconnu : le film part du début et le lecteur cherche la réplique dans toute sa copie (player/sceneRefine.ts). */
function playOpts(film: SceneFilm, mode: string, at: number | null, pos: number | null = null): Record<string, unknown> | null {
  if (mode === 'start') return { resume: 'ask' };
  const lines = [film.def.q, film.def.fr ?? film.def.en ?? ''].filter(Boolean);
  const stopLabel = t('Fin de la scène. Appuie sur Lecture pour continuer le film.');
  if (at === null) return blindOpts(film, mode, pos);
  const w = sceneWindow(film.def, at);
  if (mode === 'here') return { resume: 'none', startAt: w.start };
  if (mode === 'continue') return { resume: 'none', startAt: Math.max(pos ?? w.stop, w.start) };
  const from = pos !== null && pos >= w.start && pos < w.stop - 2 ? pos : w.start;
  // `scene` : le lecteur recale la scène sur les sous-titres de la copie lue (moment estimé sur une autre copie).
  const scene = pos === null ? { lines, at, before: at - w.start, after: w.stop - at } : undefined;
  return { resume: 'none', startAt: from, stopAt: w.stop, stopLabel, ...(scene ? { scene } : {}) };
}

/** Moment inconnu : le film part du début (arrêt provisoire jamais atteint) et le lecteur cherche la réplique dans sa copie. */
function blindOpts(film: SceneFilm, mode: string, pos: number | null): Record<string, unknown> {
  if (mode === 'continue') return { resume: 'none', startAt: pos ?? 0 };
  const here = mode === 'here';
  const scene = { lines: sceneFindOf(film).lines, at: null, ...sceneSpan(film.def), ...(here ? { open: true } : {}) };
  return { resume: 'none', startAt: 0, stopAt: SCENE_SEARCH_STOP, ...(here ? {} : { stopLabel: t('Fin de la scène. Appuie sur Lecture pour continuer le film.') }), scene };
}

// ---------- Aperçu sur une carte ----------

/** Carte survolée (souris) ou choisie (clavier, télécommande) assez longtemps : la scène s'y lit, muette, comme un short. */
const PEEK_DELAY_MS = 1500;
let peek: { card: HTMLElement; timer: number; handle: PreviewHandle | null } | null = null;

function armPeek(card: HTMLElement): void {
  if (peek && peek.card === card) return;
  stopPeek();
  const film = filmsById.get(card.dataset.scopen ?? '');
  if (!film || open || reelOpen() || card.classList.contains('is-spoil') || reduceMotion()) return;
  void locateScene(film).catch(() => null); // le moment se cherche déjà : l'aperçu, puis Entrée, partent plus vite
  const my = token;
  peek = { card, timer: window.setTimeout(() => { if (my === token) void startPeek(card, film); }, PEEK_DELAY_MS), handle: null };
}

async function startPeek(card: HTMLElement, film: SceneFilm): Promise<void> {
  const at = await locateScene(film).catch(() => null);
  const host = card.querySelector<HTMLElement>('.sc-thumb');
  if (!peek || peek.card !== card || open || reelOpen() || !host || !card.isConnected) return;
  const w = typeof at === 'number' ? sceneWindow(film.def, at) : null;
  peek.handle = sceneDeps.preview(host, {
    request: { type: 'movie', id: String(film.tmdbId), name: film.title, key: keyOf(film), imdb: film.def.imdb },
    start: w ? w.start : null,
    stop: w ? w.stop : null,
    find: sceneFindOf(film),
    muted: true,
    onPlaying: () => { if (peek && peek.card === card) card.classList.add('is-peek'); },
    onEnd: () => { if (peek && peek.card === card) stopPeek(); },
    onFail: () => { if (peek && peek.card === card) stopPeek(); },
  });
}

function stopPeek(): void {
  if (!peek) return;
  clearTimeout(peek.timer);
  peek.handle?.stop();
  peek.card.classList.remove('is-peek');
  peek = null;
}

const cardOf = (t: EventTarget | null): HTMLElement | null => (t instanceof Element ? t.closest<HTMLElement>('.sc-card[data-scopen]') : null);

function onPointerOver(e: PointerEvent): void {
  if (state.kind !== 'scenes' || e.pointerType !== 'mouse') return;
  const card = cardOf(e.target);
  if (card) armPeek(card);
}

function onPointerOut(e: PointerEvent): void {
  const card = cardOf(e.target);
  if (card && peek && peek.card === card && !card.contains(e.relatedTarget as Node | null)) stopPeek();
}

function onFocusIn(e: FocusEvent): void {
  if (state.kind !== 'scenes') return;
  const card = cardOf(e.target);
  if (card) armPeek(card);
  else if (peek && !(e.target instanceof Node && peek.card.contains(e.target))) stopPeek();
}

// ---------- Événements ----------

/** Actions des boutons de la page, par attribut `data-*` (dans l'ordre de priorité). */
const CLICKS: ReadonlyArray<readonly [string, (el: HTMLElement) => void]> = [
  ['screel', (el) => reelFrom(el)],
  ['scopen', (el) => (el.matches('.sc-card:not(.is-spoil)') ? reelFrom(el) : openScene(el.dataset.scopen ?? '', el))],
  ['scplay', (el) => { if (el.dataset.scid) launch(el.dataset.scid, el.dataset.scplay ?? '', el); }],
  ['scnav', (el) => step(Number(el.dataset.scnav))],
  ['scslide', (el) => step(0, Number(el.dataset.scslide))],
  ['scpause', () => togglePause()],
  ['scclose', () => closeScene()],
  ['scclip', () => playClip()],
  ['sctoggle', () => toggleInline()],
  ['scmute', () => muteInline()],
  ['screplay', () => replayInline()],
  ['scmood', (el) => setMood(el.dataset.scmood ?? '')],
];
const CLICK_SELECTOR = CLICKS.map(([k]) => '[data-' + k + ']').join(',') + ',#sc-ov';

function onClick(e: MouseEvent): void {
  if (state.kind !== 'scenes' || !(e.target instanceof Element)) return;
  const el = e.target.closest<HTMLElement>(CLICK_SELECTOR);
  if (!el) return;
  if (el.id === 'sc-ov') { if (e.target === el) closeScene(); return; }
  e.preventDefault();
  const hit = CLICKS.find(([k]) => el.hasAttribute('data-' + k));
  if (hit) hit[1](el);
}

// ---------- Enchaînement plein écran ----------

/**
 * Scènes à la suite, façon stories (sceneReel.ts) : depuis le carrousel, les 10 du jour à partir de celle affichée ; depuis
 * une carte ou « Tout enchaîner », les scènes de la rangée (révélations exclues) à partir de celle choisie.
 */
function reelFrom(el: HTMLElement): void {
  const which = el.dataset.screel ?? '';
  let films: SceneFilm[] = [];
  let start = 0;
  let label = '';
  if (which === 'day') {
    films = car ? car.films : [];
    start = Math.max(0, films.findIndex((f) => f.def.id === el.dataset.scid));
    label = t('Scènes du jour');
  } else {
    const section = el.closest('.sc-row');
    const cards = Array.from(section?.querySelectorAll<HTMLElement>('.sc-card[data-scopen]:not(.is-spoil)') ?? []);
    films = cards.map((c) => filmsById.get(c.dataset.scopen ?? '')).filter((f): f is SceneFilm => !!f);
    start = Math.max(0, films.findIndex((f) => f.def.id === el.dataset.scopen));
    label = section?.querySelector('.row-title')?.firstChild?.textContent?.trim() ?? '';
  }
  if (!films.length) return;
  stopPeek();
  if (car) clearTimeout(car.timer);
  openReel({
    films, index: start, label, opener: el, host: detailEl,
    line: (f) => line(f.def),
    preview: (host, o) => sceneDeps.preview(host, o),
    launch: (f, pos, at) => launch(f.def.id, pos !== null ? 'continue' : 'here', el, { pos, at }),
    onClose: () => arm(),
  });
}

function togglePause(): void {
  if (!car) return;
  car.paused = !car.paused;
  paintSlide();
}

function setMood(m: string): void {
  mood = m;
  const pills = detailEl.querySelector('.sc-moods');
  // eslint-disable-next-line laststream/no-html-sink -- libellés traduits, valeurs fixes échappées
  if (pills) pills.innerHTML = moodPills();
  pills?.querySelector<HTMLElement>('[data-scmood="' + m + '"]')?.focus({ preventScroll: true });
  void paintRows(token);
}

function onKey(e: KeyboardEvent): void {
  if (state.kind !== 'scenes') return;
  if (open && (e.key === 'Escape' || e.key === 'Backspace' || e.key === 'GoBack')) {
    if (e.key === 'Backspace' && e.target instanceof Element && e.target.closest('input, textarea')) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    closeScene();
    return;
  }
}

detailEl.addEventListener('click', onClick);
detailEl.addEventListener('pointerover', onPointerOver);
detailEl.addEventListener('pointerout', onPointerOut);
detailEl.addEventListener('focusin', onFocusIn);
document.addEventListener('keydown', onKey, true);
