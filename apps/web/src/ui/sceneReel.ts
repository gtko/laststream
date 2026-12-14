/* Scènes cultes à la suite, en plein écran façon stories (demande de gregoire, 2026-12-14, maquette C) : la scène affichée
 * se lit tout de suite, les 2 suivantes sont préparées en silence pendant ce temps (lien, moment, son vérifié) pour que le
 * passage soit immédiat ; à la fin de la dernière, on repart de la première. Segments en haut, ← → ou côtés de l'écran
 * pour changer, carte « Ensuite » en bas à droite. Jamais de film complet ouvert d'office : un bouton le propose. */
import '../styles/sceneReel.css';
import { locateScene, markSceneSeen, sceneSpan, sceneWindow, type SceneFilm } from '../data/scenes';
import { IMG } from './constants';
import { ICON } from './icons';
import { laterButtonHTML } from './library';
import type { PreviewHandle, PreviewOptions } from './scenePreview';
import { esc } from './util';
import { t } from '../i18n';

/** Ce que la page des scènes fournit à l'enchaînement. */
export interface ReelContext {
  films: SceneFilm[];
  index: number;
  /** Dans quoi on enchaîne (« Scènes du jour », « Pour rire »…). */
  label: string;
  opener: HTMLElement | null;
  host: HTMLElement;
  line(f: SceneFilm): string;
  preview(host: HTMLElement, o: PreviewOptions): PreviewHandle;
  /** Film complet depuis la scène (`pos` : où en est la scène affichée, en secondes du film). */
  launch(f: SceneFilm, pos: number | null, at: number | null): void;
  onClose(): void;
}

/** Scènes préparées d'avance derrière celle qui joue. */
const AHEAD = 2;
/** Scène illisible : délai avant de passer à la suivante (le temps de lire le message). */
const SKIP_AFTER_FAIL_MS = 3500;
/** Glissé du doigt ou de la souris à partir duquel on change de scène (px). */
const SWIPE_PX = 60;

type SlotState = 'prep' | 'ready' | 'playing' | 'failed';
interface Slot {
  film: SceneFilm;
  el: HTMLElement;
  handle: PreviewHandle | null;
  state: SlotState;
  note: string;
  at: number | null | undefined;
  win: { start: number; stop: number } | null;
}

interface Reel {
  ctx: ReelContext;
  root: HTMLElement;
  index: number;
  slots: Map<number, Slot>;
  paused: boolean;
  muted: boolean;
  /** Échecs de suite : au tour complet sans rien de lisible, l'enchaînement s'arrête. */
  fails: number;
  skip: number;
  tick: number;
  swipeX: number | null;
}

let reel: Reel | null = null;

export const reelOpen = (): boolean => !!reel;

const keyOf = (f: SceneFilm): string => 'movie:' + f.tmdbId;
const at = (r: Reel, i: number): number => ((i % r.ctx.films.length) + r.ctx.films.length) % r.ctx.films.length;

export function openReel(ctx: ReelContext): void {
  closeReel(false);
  if (!ctx.films.length) return;
  const root = document.createElement('div');
  root.className = 'sc-reel';
  root.setAttribute('role', 'dialog');
  root.setAttribute('aria-modal', 'true');
  root.setAttribute('aria-label', t('Scènes cultes à la suite'));
  root.tabIndex = -1;
  // eslint-disable-next-line laststream/no-html-sink -- gabarit fixe, textes traduits ; le contenu des scènes passe par paint()
  root.innerHTML = '<div class="sc-rl-stage" id="sc-rl-stage"></div><div class="sc-rl-shade" aria-hidden="true"></div>' +
    '<div class="sc-rl-top"><div class="sc-rl-segs" aria-hidden="true"></div><div class="sc-rl-bar"><p class="sc-rl-kick"></p>' +
    '<div class="sc-rl-ctl" data-nav>' +
    '<button type="button" class="sc-rl-btn" data-rlmute></button>' +
    '<button type="button" class="sc-rl-btn" data-rlpause></button>' +
    '<button type="button" class="sc-rl-btn" data-rlclose aria-label="' + t('Quitter') + '">' + ICON.close + '</button></div></div></div>' +
    '<button type="button" class="sc-rl-side is-prev" data-rlnav="-1" tabindex="-1" aria-label="' + t('Scène précédente') + '">' + ICON.chev + '</button>' +
    '<button type="button" class="sc-rl-side is-next" data-rlnav="1" tabindex="-1" aria-label="' + t('Scène suivante') + '">' + ICON.chev + '</button>' +
    '<blockquote class="sc-rl-q"></blockquote><p class="sc-rl-msg" role="status"></p>' +
    '<div class="sc-rl-info"><h2 class="sc-rl-t"></h2><p class="sc-rl-m"></p><div class="sc-rl-acts" data-nav></div></div>' +
    '<div class="sc-rl-next"></div><p class="sc-rl-hint">' + t('← → ou un clic sur un côté pour changer de scène') + '</p>';
  ctx.host.append(root);
  reel = { ctx, root, index: at({ ctx } as Reel, ctx.index), slots: new Map(), paused: false, muted: false, fails: 0, skip: 0, tick: 0, swipeX: null };
  document.documentElement.classList.add('sc-reel-open');
  root.addEventListener('click', onClick);
  root.addEventListener('keydown', onKey);
  root.addEventListener('pointerdown', (e) => { if (reel && !(e.target as Element).closest('button')) reel.swipeX = e.clientX; });
  root.addEventListener('pointerup', onSwipe);
  const r = reel;
  r.tick = window.setInterval(() => { if (reel === r) paintProgress(r); }, 250);
  show(r);
  root.focus({ preventScroll: true });
}

export function closeReel(restore = true): void {
  const r = reel;
  if (!r) return;
  reel = null;
  clearTimeout(r.skip);
  clearInterval(r.tick);
  for (const s of r.slots.values()) s.handle?.stop();
  r.slots.clear();
  r.root.remove();
  document.documentElement.classList.remove('sc-reel-open');
  if (restore && r.ctx.opener?.isConnected) r.ctx.opener.focus({ preventScroll: true });
  r.ctx.onClose();
}

/** Affiche la scène `r.index`, lance sa lecture et prépare les suivantes ; les autres scènes préparées sont libérées. */
function show(r: Reel): void {
  clearTimeout(r.skip);
  const n = r.ctx.films.length;
  const keep = new Set<number>();
  for (let k = 0; k <= Math.min(AHEAD, n - 1); k++) keep.add(at(r, r.index + k));
  for (const [i, s] of r.slots) if (!keep.has(i)) { s.handle?.stop(); s.el.remove(); r.slots.delete(i); }
  for (const i of keep) if (!r.slots.has(i)) prepare(r, i);
  const cur = r.slots.get(r.index);
  for (const [i, s] of r.slots) s.el.classList.toggle('is-now', i === r.index);
  if (cur) {
    cur.handle?.release();
    if (cur.state === 'playing') applySound(r, cur);
    if (cur.state === 'failed') failed(r, cur);
  }
  paint(r);
}

function prepare(r: Reel, i: number): void {
  const film = r.ctx.films[i] as SceneFilm;
  const el = document.createElement('div');
  el.className = 'sc-rl-slot';
  const bg = IMG('w1280', film.backdropPath);
  if (bg) {
    const img = document.createElement('img');
    img.className = 'sc-rl-bg';
    img.src = bg;
    img.alt = '';
    img.decoding = 'async';
    el.append(img);
  }
  r.root.querySelector('#sc-rl-stage')?.append(el);
  const slot: Slot = { film, el, handle: null, state: 'prep', note: '', at: undefined, win: null };
  r.slots.set(i, slot);
  void locateScene(film).catch(() => null).then((found) => {
    if (reel !== r || r.slots.get(i) !== slot) return;
    slot.at = found;
    slot.win = typeof found === 'number' ? sceneWindow(film.def, found) : null;
    slot.handle = r.ctx.preview(el, {
      request: { type: 'movie', id: String(film.tmdbId), name: film.title, key: keyOf(film), imdb: film.def.imdb },
      start: slot.win ? slot.win.start : null,
      stop: slot.win ? slot.win.stop : null,
      find: { imdb: film.def.imdb, lines: [film.def.q, film.def.fr ?? film.def.en ?? ''].filter(Boolean), ...sceneSpan(film.def) },
      hold: true,
      onLocated: (a) => {
        slot.at = a;
        slot.win = sceneWindow(film.def, a);
      },
      onReady: () => {
        slot.state = 'ready';
        if (reel === r) paintNext(r);
      },
      onPlaying: () => {
        slot.state = 'playing';
        if (reel !== r || r.slots.get(r.index) !== slot) return;
        r.fails = 0;
        markSceneSeen(film.def.id, Date.now());
        applySound(r, slot);
        paint(r);
      },
      onEnd: () => { if (reel === r && r.slots.get(r.index) === slot && !r.paused) step(r, 1); },
      onFail: (msg) => {
        slot.state = 'failed';
        slot.note = msg;
        slot.handle?.stop();
        slot.handle = null;
        if (reel !== r) return;
        if (r.slots.get(r.index) === slot) failed(r, slot);
        else paintNext(r);
      },
    });
    // Devenue la scène affichée pendant la recherche du moment : elle part tout de suite.
    if (r.slots.get(r.index) === slot) slot.handle.release();
  });
}

/** Scène affichée illisible ici : message, puis la suivante (sauf pause, ou tour complet sans rien de lisible). */
function failed(r: Reel, s: Slot): void {
  r.fails++;
  paint(r);
  if (r.paused) return;
  if (r.fails >= r.ctx.films.length) { setMsg(r, t('Aucune de ces scènes ne se lit ici pour l’instant. Réessaie plus tard ou lance un film.')); return; }
  setMsg(r, s.note || t('Cette scène ne se lit pas ici.'));
  r.skip = window.setTimeout(() => { if (reel === r) step(r, 1); }, SKIP_AFTER_FAIL_MS);
}

function applySound(r: Reel, s: Slot): void {
  const v = s.handle?.video();
  if (!v) return;
  v.muted = r.muted;
  if (r.paused) v.pause();
}

function step(r: Reel, delta: number): void {
  const v = r.slots.get(r.index)?.handle?.video();
  if (v) v.pause();
  r.index = at(r, r.index + delta);
  r.paused = false;
  setMsg(r, '');
  show(r);
}

function setMsg(r: Reel, text: string): void {
  const el = r.root.querySelector('.sc-rl-msg');
  if (el) el.textContent = text;
}

// ---------- Dessin ----------

function paint(r: Reel): void {
  paintText(r);
  paintActs(r);
  paintCtl(r);
  paintNext(r);
  paintProgress(r);
}

function paintText(r: Reel): void {
  const cur = r.slots.get(r.index);
  const f = r.ctx.films[r.index] as SceneFilm;
  const wait = !cur || cur.state === 'prep' || cur.state === 'ready';
  const set = (sel: string, text: string): void => { const el = r.root.querySelector(sel); if (el) el.textContent = text; };
  set('.sc-rl-q', '« ' + r.ctx.line(f) + ' »');
  set('.sc-rl-t', f.title);
  set('.sc-rl-m', [f.year, wait ? t('je prépare la scène…') : ''].filter(Boolean).join(' · '));
  set('.sc-rl-kick', t('Scène {n} sur {total}', { n: r.index + 1, total: r.ctx.films.length }) + ' · ' + r.ctx.label);
  r.root.classList.toggle('is-wait', wait);
  const segs = r.root.querySelector<HTMLElement>('.sc-rl-segs');
  // eslint-disable-next-line laststream/no-html-sink -- segments vides, aucun texte
  if (segs) segs.innerHTML = r.ctx.films.map((_, i) => '<i' + (i < r.index ? ' class="is-done"' : i === r.index ? ' class="is-now"' : '') + '><b></b></i>').join('');
}

function paintActs(r: Reel): void {
  const acts = r.root.querySelector<HTMLElement>('.sc-rl-acts');
  if (!acts) return;
  const f = r.ctx.films[r.index] as SceneFilm;
  const act = document.activeElement instanceof HTMLElement && acts.contains(document.activeElement) ? document.activeElement : null;
  const had = act ? ['data-rlfilm', 'data-later', 'data-open'].find((k) => act.hasAttribute(k)) ?? '' : '';
  // eslint-disable-next-line laststream/no-html-sink -- textes traduits, clé du film échappée par esc
  acts.innerHTML = '<button type="button" class="btn btn-primary" data-rlfilm>' + ICON.play + t('Voir le film depuis ici') + '</button>' +
    laterButtonHTML(keyOf(f)) + '<button type="button" class="btn-round" data-open="' + esc(keyOf(f)) + '" aria-label="' + t('Plus d’infos') + '" data-tip="' + t('Plus d’infos') + '">' + ICON.info + '</button>';
  if (had) acts.querySelector<HTMLElement>('[' + had + ']')?.focus({ preventScroll: true });
}

function paintCtl(r: Reel): void {
  const mute = r.root.querySelector<HTMLElement>('[data-rlmute]');
  if (mute) {
    // eslint-disable-next-line laststream/no-html-sink -- icône fixe
    mute.innerHTML = r.muted ? ICON.mute : ICON.sound;
    mute.setAttribute('aria-label', r.muted ? t('Activer le son') : t('Couper le son'));
    mute.setAttribute('aria-pressed', String(r.muted));
  }
  const pause = r.root.querySelector<HTMLElement>('[data-rlpause]');
  if (pause) {
    // eslint-disable-next-line laststream/no-html-sink -- icône fixe
    pause.innerHTML = r.paused ? ICON.play : ICON.pause;
    pause.setAttribute('aria-label', r.paused ? t('Reprendre') : t('Pause'));
    pause.setAttribute('aria-pressed', String(r.paused));
  }
}

function paintNext(r: Reel): void {
  const host = r.root.querySelector<HTMLElement>('.sc-rl-next');
  if (!host) return;
  if (r.ctx.films.length < 2) { host.replaceChildren(); return; }
  const i = at(r, r.index + 1);
  const f = r.ctx.films[i] as SceneFilm;
  const s = r.slots.get(i);
  const state = !s || s.state === 'prep' ? ['prep', t('En préparation')] : s.state === 'failed' ? ['fail', t('Indisponible ici')] : ['ok', t('Prête')];
  const img = IMG('w300', f.backdropPath);
  // eslint-disable-next-line laststream/no-html-sink -- textes TMDB et du catalogue échappés par esc
  host.innerHTML = '<button type="button" class="sc-rl-nx" data-rlnav="1" tabindex="-1" aria-label="' + esc(t('Ensuite : {title}', { title: f.title })) + '">' +
    '<span class="sc-rl-nx-i">' + (img ? '<img src="' + esc(img) + '" alt="" decoding="async">' : '') + '</span>' +
    '<span class="sc-rl-nx-t"><small class="is-' + state[0] + '">' + esc(t('Ensuite')) + ' · ' + esc(state[1] as string) + '</small><b>« ' + esc(r.ctx.line(f)) + ' »</b><span>' + esc(f.title) + (f.year ? ' · ' + esc(f.year) : '') + '</span></span></button>';
}

/** Remplissage du segment de la scène affichée, d'après la position de la lecture dans la fenêtre de la scène. */
function paintProgress(r: Reel): void {
  const s = r.slots.get(r.index);
  const bar = r.root.querySelector<HTMLElement>('.sc-rl-segs .is-now b');
  if (!bar) return;
  const pos = s?.handle?.position() ?? null;
  const w = s?.win;
  const p = pos !== null && w && w.stop > w.start ? Math.min(1, Math.max(0, (pos - w.start) / (w.stop - w.start))) : 0;
  bar.style.width = (p * 100).toFixed(1) + '%';
}

// ---------- Commandes ----------

function togglePause(r: Reel): void {
  r.paused = !r.paused;
  const v = r.slots.get(r.index)?.handle?.video();
  if (v) {
    if (r.paused) v.pause();
    else void v.play().catch(() => undefined);
  }
  const cur = r.slots.get(r.index);
  if (!r.paused && cur?.state === 'failed') failed(r, cur);
  if (r.paused) clearTimeout(r.skip);
  paintCtl(r);
}

function toggleMute(r: Reel): void {
  r.muted = !r.muted;
  const v = r.slots.get(r.index)?.handle?.video();
  if (v) v.muted = r.muted;
  paintCtl(r);
}

function onClick(e: MouseEvent): void {
  const r = reel;
  const el = e.target instanceof Element ? e.target.closest<HTMLElement>('button') : null;
  if (!r || !el) return;
  if (el.dataset.rlnav) { e.preventDefault(); step(r, Number(el.dataset.rlnav)); return; }
  if (el.hasAttribute('data-rlpause')) { e.preventDefault(); togglePause(r); return; }
  if (el.hasAttribute('data-rlmute')) { e.preventDefault(); toggleMute(r); return; }
  if (el.hasAttribute('data-rlclose')) { e.preventDefault(); closeReel(); return; }
  if (el.hasAttribute('data-rlfilm')) {
    e.preventDefault();
    const s = r.slots.get(r.index);
    const f = r.ctx.films[r.index] as SceneFilm;
    const pos = s?.handle?.position() ?? null;
    const found = typeof s?.at === 'number' ? s.at : null;
    closeReel(false);
    r.ctx.launch(f, pos, found);
  }
  // Plus tard et Plus d'infos : gérés par l'application (data-later, data-open ; la fiche ferme la page, donc l'enchaînement).
}

const BACK_KEYS = new Set(['Escape', 'Backspace', 'GoBack', 'BrowserBack']);

/**
 * Clavier et télécommande. Sur l'écran (focus sur l'enchaînement) : ← → changent de scène, OK/Espace met en pause, ↓ descend
 * aux boutons. Dans les boutons : ← → passent d'un bouton à l'autre (navigation de l'app), ↑ remonte à l'écran.
 */
const focusIn = (sel: string) => (r: Reel): void => { r.root.querySelector<HTMLElement>(sel)?.focus({ preventScroll: true }); };
const STAGE_KEYS: Readonly<Record<string, (r: Reel) => void>> = {
  ArrowRight: (r) => step(r, 1),
  ArrowLeft: (r) => step(r, -1),
  ' ': togglePause,
  Enter: togglePause,
  ArrowDown: focusIn('[data-rlfilm]'),
  ArrowUp: focusIn('[data-rlpause]'),
};
const backToStage = (r: Reel): void => r.root.focus({ preventScroll: true });

function keyAction(r: Reel, e: KeyboardEvent): ((r: Reel) => void) | null {
  if (BACK_KEYS.has(e.key)) return () => closeReel();
  if (e.key === 'm' || e.key === 'M') return toggleMute;
  if (e.target === r.root) return STAGE_KEYS[e.key] ?? null;
  const el = e.target instanceof Element ? e.target : null;
  if (e.key === 'ArrowUp' && el?.closest('.sc-rl-acts')) return backToStage;
  if (e.key === 'ArrowDown' && el?.closest('.sc-rl-ctl')) return backToStage;
  return null;
}

function onKey(e: KeyboardEvent): void {
  const r = reel;
  const act = r ? keyAction(r, e) : null;
  if (!r || !act) return;
  e.preventDefault();
  e.stopPropagation();
  act(r);
}

function onSwipe(e: PointerEvent): void {
  const r = reel;
  if (!r || r.swipeX === null) return;
  const dx = e.clientX - r.swipeX;
  r.swipeX = null;
  if (Math.abs(dx) >= SWIPE_PX) step(r, dx < 0 ? 1 : -1);
}
