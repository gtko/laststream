/* « Chercher une réplique » dans le lecteur (LAST-1723) : panneau latéral, recherche floue dans les sous-titres (piste
 * affichée, sinon pistes lues pour l'occasion, langue voulue puis langue d'origine ou anglais), saut au bon moment.
 * Tout se passe sur l'appareil, sans service payant. Module chargé à la demande (premier clic ou touche D) : hors budget
 * de démarrage. */
import '../styles/dialog-search.css';
import { dialogClock, parseSubtitles } from '@laststream/protocol/dialog';
import { wantedSubLang } from '../data/langPrefs';
import { findInSources, highlightHtml, pickDialogTracks } from './dialogFind';
import { refinedAt, refinedWindow, sceneLaunchOf, type SceneLaunch } from './sceneRefine';
import { isOfflineView } from './offlinePlay';
import { serverAlive, serverBase, subtitlesVttUrl } from './server';
import { normalizeLang } from './tracks';
import { allSubtitleTracks, ensureExternalSubs } from './sessionTracks';
import { S, activeLangPrefs, originalLangOf } from './sessionState';
import { getLocale, t as tr } from '../i18n';
import type { DialogResult, DialogSource, DialogTrack } from './dialogFind';
import type { PlayerEngine, PlayerSession, PlayerUI } from './sessionTypes';
import { unlockFeature } from '../data/features';

type DialogState = NonNullable<PlayerSession['dialog']>;
/** Piste de sous-titres lisible pour la recherche (piste du fichier ou externe). */
type SubTrack = DialogTrack & { url: string; selected?: boolean };
const ui = (): PlayerUI => S.ui as PlayerUI;

const PANEL = 'dialog';
const DEBOUNCE_MS = 140;
/** Recul avant la réplique : on arrive juste avant qu'elle soit dite. */
const LEAD_SEC = 1.5;

const esc = (s: unknown): string => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** État de la recherche, propre à la session de lecture. */
function stateOf(p: PlayerSession): DialogState {
  if (!p.dialog) p.dialog = { sources: [], loading: null, loadedFor: null, query: '', results: [] };
  return p.dialog;
}

export const isDialogOpen = () => !!S.ui && S.ui.panel === PANEL;

export function toggleDialog(): void {
  if (isDialogOpen()) { ui().closePanel(); return; }
  openDialog();
  unlockFeature('dialogues');
}

async function fetchText(p: PlayerSession, track: SubTrack): Promise<string> {
  const up = !isOfflineView(p.view) && (await serverAlive());
  const via = up && track.origin === 'external' ? subtitlesVttUrl(serverBase(), track.url) : track.url;
  try { return await (await fetch(via)).text(); } catch (_) { return (await (await fetch(track.url)).text()); }
}

/** Sources de répliques : la piste affichée (calée), puis une ou deux pistes lues pour la recherche. */
async function loadSources(p: PlayerSession): Promise<DialogSource[]> {
  const s = p.subs;
  const out: DialogSource[] = [];
  const subTracks = (): SubTrack[] => allSubtitleTracks() as SubTrack[];
  const shown = s.native ? s.nativeCues || [] : s.cues;
  const selected = s.selectedId ? subTracks().find((t) => t.id === s.selectedId) : null;
  if (shown && shown.length) out.push({ cues: shown, offset: s.offset + s.shift, rate: s.rate || 1, lang: (selected && selected.lang) || '' });
  if (!s.external.length) { try { await ensureExternalSubs(false); } catch (_) { /* sans sous-titres externes : pistes du fichier seules */ } }
  if (S.P !== p) return out;
  const wanted = [wantedSubLang(activeLangPrefs()), normalizeLang(getLocale()), originalLangOf(p), 'en'].map((l) => normalizeLang(l));
  const tracks = pickDialogTracks(subTracks(), wanted, out.map((o) => o.lang).filter(Boolean), out.length ? 1 : 2);
  const loaded = await Promise.all(tracks.map(async (t): Promise<DialogSource | null> => {
    try {
      const cues = parseSubtitles(await fetchText(p, t), t.url);
      const shift = t.origin === 'embedded' ? -(p.probeTracks.startTime || 0) : 0;
      return cues.length ? { cues, offset: shift, rate: 1, lang: t.lang || '' } : null;
    } catch (_) { return null; }
  }));
  return [...out, ...loaded.filter((x): x is DialogSource => x !== null)];
}

function ensureSources(p: PlayerSession): Promise<DialogSource[]> {
  const d = stateOf(p);
  const key = (p.view && p.view.index) + '#' + (p.subs.selectedId || '') + '#' + p.subs.cues.length;
  if (d.loading && d.loadedFor === key) return d.loading;
  d.loadedFor = key;
  d.loading = loadSources(p).then((src) => { if (S.P === p) d.sources = src; return src; });
  return d.loading;
}

function panelEl(): Element | null {
  return isDialogOpen() ? document.querySelector('.lp-panel .lp-dlg') : null;
}

function openDialog(): void {
  const p = S.P;
  if (!p || !p.view || !p.engine) return;
  const d = stateOf(p);
  const host = ui().mountPanel(PANEL, tr('Chercher une réplique')) as HTMLElement;
  // eslint-disable-next-line laststream/no-html-sink -- textes fixes et saisie échappés par esc()
  host.innerHTML =
    '<div class="lp-dlg">' +
    '<form class="lp-dlg-form" data-dlg-form><input class="lp-search lp-dlg-input" type="text" inputmode="search" enterkeyhint="search" autocomplete="off" spellcheck="false"' +
    ' placeholder="' + esc(tr('« Je suis ton père »…')) + '" aria-label="' + esc(tr('Réplique à chercher')) + '" value="' + esc(d.query) + '" data-dlg-input></form>' +
    '<p class="lp-dlg-status" role="status" aria-live="polite" data-dlg-status></p>' +
    '<ol class="lp-dlg-list" data-dlg-list></ol>' +
    '</div>';
  const input = host.querySelector('[data-dlg-input]') as HTMLInputElement;
  let timer: ReturnType<typeof setTimeout> | undefined;
  input.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(() => runSearch(p, input.value), DEBOUNCE_MS); });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') { const first = host.querySelector<HTMLElement>('.lp-dlg-hit'); if (first) { e.preventDefault(); first.focus(); } }
  });
  (host.querySelector('[data-dlg-form]') as HTMLFormElement).addEventListener('submit', (e) => {
    e.preventDefault();
    clearTimeout(timer);
    void runSearch(p, input.value).then(() => { const first = host.querySelector<HTMLElement>('.lp-dlg-hit'); if (first) first.focus(); });
  });
  host.addEventListener('click', (e) => {
    const b = e.target instanceof Element ? e.target.closest('[data-dlg-at]') : null;
    if (!b) return;
    jump(p, Number(b.getAttribute('data-dlg-at')));
  });
  host.addEventListener('keydown', (e) => {
    const t = e.target;
    if (!(t instanceof HTMLElement) || t === input) return;
    if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
    const items = Array.from(host.querySelectorAll<HTMLElement>('.lp-dlg-hit'));
    const i = items.indexOf(t);
    if (i < 0) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    if (e.key === 'ArrowUp' && i === 0) input.focus();
    else (items[i + (e.key === 'ArrowDown' ? 1 : -1)] || t).focus();
  }, true);
  input.focus({ preventScroll: true });
  render(p);
  void ensureSources(p).then(() => { if (isDialogOpen() && S.P === p) { if (d.query) void runSearch(p, d.query); else render(p); } });
}

async function runSearch(p: PlayerSession, raw: string): Promise<void> {
  const d = stateOf(p);
  const query = String(raw || '').trim();
  d.query = query;
  if (!query) { d.results = []; render(p); return; }
  const sources = d.sources.length ? d.sources : await ensureSources(p);
  if (S.P !== p || d.query !== query) return;
  d.results = findInSources(sources, query, 8);
  render(p);
}

function jump(p: PlayerSession, at: number): void {
  if (!Number.isFinite(at) || S.P !== p || !p.engine) return;
  const to = Math.max(0, at - LEAD_SEC);
  // Import à l'exécution : sessionActions importe déjà ce module à la demande (pas de cycle au chargement).
  void import('./sessionActions').then((m) => {
    m.seekTo(to);
    ui().closePanel();
    const eng = p.engine as PlayerEngine;
    if (eng.state().paused) eng.play();
    ui().toast(tr('Réplique à {time}', { time: dialogClock(at) }), 2200);
  });
}

const hitHtml = (r: DialogResult, many: boolean): string =>
  '<li><button type="button" class="lp-dlg-hit" data-dlg-at="' + r.time.toFixed(2) + '">' +
  '<span class="lp-dlg-time">' + esc(dialogClock(r.time)) + '</span>' +
  '<span class="lp-dlg-text"><span class="lp-dlg-line">' + highlightHtml(r.text, r.matched) + '</span>' +
  '</span>' +
  (many && r.lang ? '<span class="lp-dlg-lang">' + esc(r.lang.toUpperCase()) + '</span>' : '') +
  '</button></li>';

function render(p: PlayerSession): void {
  const root = panelEl();
  if (!root) return;
  const d = stateOf(p);
  const status = root.querySelector('[data-dlg-status]') as HTMLElement;
  const list = root.querySelector('[data-dlg-list]') as HTMLElement;
  const many = new Set(d.sources.map((s) => s.lang)).size > 1;
  let msg = '';
  if (!d.sources.length && d.loading) msg = tr('Lecture des sous-titres…');
  else if (!d.sources.length) msg = tr('Aucun sous-titre lisible pour ce titre : la recherche dans les dialogues n’est pas possible.');
  else if (!d.query) msg = tr('Tape une réplique, même approximative, ou quelques mots de la scène.');
  else if (!d.results.length) msg = tr('Aucune réplique trouvée. Essaie d’autres mots, ou dans la langue d’origine.');
  status.textContent = msg;
  // eslint-disable-next-line laststream/no-html-sink -- textes des sous-titres échappés (hitHtml, highlightHtml)
  list.innerHTML = d.results.map((r) => hitHtml(r, many)).join('');
}

/** Recherche dans toute la copie : essais au plus, et attente entre deux (pistes du fichier et sous-titres externes encore en route). */
const SEARCH_TRIES = 3;
const SEARCH_RETRY_MS = 5000;

/**
 * Scène culte (LAST-1728) : cherche la réplique dans les sous-titres de la copie lue et recale la scène (début, arrêt) si
 * le moment estimé depuis une autre copie était décalé. Sans réplique sûre, rien ne bouge. Moment inconnu (introuvable
 * dans les sous-titres en ligne) : la réplique est cherchée dans toute la copie ; retrouvée, on y saute ; sinon le film
 * continue depuis le début, avec un message.
 */
export async function refineScene(p: PlayerSession): Promise<void> {
  const scene = sceneLaunchOf(p.launchOpts);
  if (!scene) return;
  const search = scene.at === null;
  if (search) ui().toast(tr('Je cherche la réplique dans cette copie du film…'), 4000);
  const at = await sceneAtInCopy(p, scene);
  if (at === undefined) return;
  const w = refinedWindow(scene, at);
  if (!w) {
    if (search) { p.stopAt = undefined; ui().toast(tr('Réplique introuvable dans cette copie : le film continue depuis le début.'), 6000); }
    return;
  }
  if (scene.open) p.stopAt = undefined;
  else { p.stopFrom = w.start; p.stopAt = w.stop; }
  p.clipArmed = false;
  const m = await import('./sessionActions.js');
  if (S.P !== p) return;
  m.seekTo(w.start);
  if (search) ui().toast(tr('Réplique retrouvée dans cette copie.'), 3000);
}

/** Moment de la réplique dans les sous-titres de la copie lue (null : introuvable ; undefined : session finie ou scène
 * abandonnée). Moment inconnu : plusieurs essais, les pistes du fichier et les sous-titres externes arrivant après coup. */
async function sceneAtInCopy(p: PlayerSession, scene: SceneLaunch): Promise<number | null | undefined> {
  const tries = scene.at === null ? SEARCH_TRIES : 1;
  for (let i = 0; ; i++) {
    const sources = await ensureSources(p);
    if (S.P !== p || p.stopAt === undefined) return undefined;
    const at = refinedAt(sources, scene);
    if (at !== null || i >= tries - 1) return at;
    await new Promise((r) => setTimeout(r, SEARCH_RETRY_MS));
    if (S.P !== p || p.stopAt === undefined) return undefined;
    stateOf(p).loadedFor = null; // relit les pistes : celles du fichier ont pu arriver entre-temps
  }
}
