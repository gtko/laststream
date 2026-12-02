/* « Chercher une réplique » dans le lecteur (LAST-1723) : panneau latéral, recherche floue dans les sous-titres (piste
 * affichée, sinon pistes lues pour l'occasion, langue voulue puis langue d'origine ou anglais), saut au bon moment.
 * Rien de net : repli IA (/lt/dialog) qui comprend une description de scène ou une phrase dans une autre langue.
 * Module chargé à la demande (premier clic ou touche D) : hors budget de démarrage. */
import '../styles/dialog-search.css';
import { dialogClock, parseSubtitles } from '@laststream/protocol/dialog';
import { postLt } from '../data/lt';
import { wantedSubLang } from '../data/langPrefs';
import { isDemo } from '../data/demo';
import { aiPayload, aiResults, findInSources, highlightHtml, pickDialogTracks, wantsAi } from './dialogFind';
import { isOfflineView } from './offlinePlay';
import { serverAlive, serverBase, subtitlesVttUrl } from './server';
import { normalizeLang } from './tracks';
import { allSubtitleTracks, ensureExternalSubs } from './sessionTracks.js';
import { S, activeLangPrefs, originalLangOf } from './sessionState.js';
import { getLocale, t as tr } from '../i18n';

const PANEL = 'dialog';
const DEBOUNCE_MS = 140;
/** Recul avant la réplique : on arrive juste avant qu'elle soit dite. */
const LEAD_SEC = 1.5;
const AI_TIMEOUT_MS = 25_000;

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** État de la recherche, propre à la session de lecture. */
function stateOf(p) {
  if (!p.dialog) p.dialog = { sources: [], loading: null, loadedFor: null, query: '', results: [], ai: 'idle', aiFor: '', aiResults: [] };
  return p.dialog;
}

export const isDialogOpen = () => !!S.ui && S.ui.panel === PANEL;

export function toggleDialog() {
  if (isDialogOpen()) { S.ui.closePanel(); return; }
  openDialog();
}

async function fetchText(p, track) {
  const up = !isOfflineView(p.view) && (await serverAlive());
  const via = up && track.origin === 'external' ? subtitlesVttUrl(serverBase(), track.url) : track.url;
  try { return await (await fetch(via)).text(); } catch (_) { return (await (await fetch(track.url)).text()); }
}

/** Sources de répliques : la piste affichée (calée), puis une ou deux pistes lues pour la recherche. */
async function loadSources(p) {
  const s = p.subs;
  const out = [];
  const shown = s.native ? s.nativeCues || [] : s.cues;
  const selected = s.selectedId ? allSubtitleTracks().find((t) => t.id === s.selectedId) : null;
  if (shown && shown.length) out.push({ cues: shown, offset: s.offset + s.shift, rate: s.rate || 1, lang: (selected && selected.lang) || '' });
  if (!s.external.length) { try { await ensureExternalSubs(false); } catch (_) { /* sans sous-titres externes : pistes du fichier seules */ } }
  if (S.P !== p) return out;
  const wanted = [wantedSubLang(activeLangPrefs()), normalizeLang(getLocale()), originalLangOf(p), 'en'].map((l) => normalizeLang(l));
  const tracks = pickDialogTracks(allSubtitleTracks(), wanted, out.map((o) => o.lang).filter(Boolean), out.length ? 1 : 2);
  const loaded = await Promise.all(tracks.map(async (t) => {
    try {
      const cues = parseSubtitles(await fetchText(p, t), t.url);
      const shift = t.origin === 'embedded' ? -(p.probeTracks.startTime || 0) : 0;
      return cues.length ? { cues, offset: shift, rate: 1, lang: t.lang || '' } : null;
    } catch (_) { return null; }
  }));
  return [...out, ...loaded.filter(Boolean)];
}

function ensureSources(p) {
  const d = stateOf(p);
  const key = (p.view && p.view.index) + '#' + (p.subs.selectedId || '') + '#' + p.subs.cues.length;
  if (d.loading && d.loadedFor === key) return d.loading;
  d.loadedFor = key;
  d.loading = loadSources(p).then((src) => { if (S.P === p) d.sources = src; return src; });
  return d.loading;
}

function panelEl() {
  return isDialogOpen() ? document.querySelector('.lp-panel .lp-dlg') : null;
}

function openDialog() {
  const p = S.P;
  if (!p || !p.view || !p.engine) return;
  const d = stateOf(p);
  const host = S.ui.mountPanel(PANEL, tr('Chercher une réplique'));
  // eslint-disable-next-line laststream/no-html-sink -- textes fixes et saisie échappés par esc()
  host.innerHTML =
    '<div class="lp-dlg">' +
    '<form class="lp-dlg-form" data-dlg-form><input class="lp-search lp-dlg-input" type="text" inputmode="search" enterkeyhint="search" autocomplete="off" spellcheck="false"' +
    ' placeholder="' + esc(tr('« Je suis ton père », ou décris la scène')) + '" aria-label="' + esc(tr('Réplique ou description de la scène')) + '" value="' + esc(d.query) + '" data-dlg-input></form>' +
    '<p class="lp-dlg-status" role="status" aria-live="polite" data-dlg-status></p>' +
    '<ol class="lp-dlg-list" data-dlg-list></ol>' +
    '<div class="lp-dlg-ai" data-dlg-ai></div>' +
    '</div>';
  const input = host.querySelector('[data-dlg-input]');
  let timer = null;
  input.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(() => runSearch(p, input.value), DEBOUNCE_MS); });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') { const first = host.querySelector('.lp-dlg-hit, .lp-dlg-ai button'); if (first) { e.preventDefault(); first.focus(); } }
  });
  host.querySelector('[data-dlg-form]').addEventListener('submit', (e) => {
    e.preventDefault();
    clearTimeout(timer);
    void runSearch(p, input.value).then(() => {
      const st = stateOf(p);
      if (wantsAi(st.query, st.results) && st.ai !== 'loading') void askAi(p);
      else { const first = host.querySelector('.lp-dlg-hit'); if (first) first.focus(); }
    });
  });
  host.addEventListener('click', (e) => {
    const b = e.target instanceof Element ? e.target.closest('[data-dlg-at], [data-dlg-ai-go]') : null;
    if (!b) return;
    if (b.hasAttribute('data-dlg-ai-go')) { void askAi(p); return; }
    jump(p, Number(b.getAttribute('data-dlg-at')));
  });
  host.addEventListener('keydown', (e) => {
    const t = e.target;
    if (!(t instanceof HTMLElement) || t === input) return;
    if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
    const items = Array.from(host.querySelectorAll('.lp-dlg-hit, .lp-dlg-ai button'));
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

async function runSearch(p, raw) {
  const d = stateOf(p);
  const query = String(raw || '').trim();
  d.query = query;
  if (query !== d.aiFor) { d.ai = 'idle'; d.aiResults = []; }
  if (!query) { d.results = []; render(p); return; }
  const sources = d.sources.length ? d.sources : await ensureSources(p);
  if (S.P !== p || d.query !== query) return;
  d.results = findInSources(sources, query, 8);
  render(p);
}

async function askAi(p) {
  const d = stateOf(p);
  const query = d.query;
  const src = d.sources[0];
  if (!query || !src || d.ai === 'loading') return;
  if (isDemo()) return;
  d.ai = 'loading';
  d.aiFor = query;
  render(p);
  try {
    const { lines, map } = aiPayload(src);
    const json = await postLt('dialog', { query, language: getLocale(), lines }, { timeoutMs: AI_TIMEOUT_MS });
    if (S.P !== p || d.query !== query) return;
    d.aiResults = aiResults(src, map, Array.isArray(json && json.hits) ? json.hits : []);
    d.ai = 'done';
  } catch (e) {
    if (S.P !== p || d.query !== query) return;
    d.ai = e && (e.code === 'ai_quota' || e.status === 429) ? 'quota' : 'error';
  }
  render(p);
}

function jump(p, at) {
  if (!Number.isFinite(at) || S.P !== p || !p.engine) return;
  const to = Math.max(0, at - LEAD_SEC);
  // Import à l'exécution : sessionActions importe déjà ce module à la demande (pas de cycle au chargement).
  void import('./sessionActions.js').then((m) => {
    m.seekTo(to);
    S.ui.closePanel();
    if (p.engine.state().paused) p.engine.play();
    S.ui.toast(tr('Réplique à {time}', { time: dialogClock(at) }), 2200);
  });
}

const hitHtml = (r, many) =>
  '<li><button type="button" class="lp-dlg-hit" data-dlg-at="' + r.time.toFixed(2) + '">' +
  '<span class="lp-dlg-time">' + esc(dialogClock(r.time)) + '</span>' +
  '<span class="lp-dlg-text"><span class="lp-dlg-line">' + highlightHtml(r.text, r.matched) + '</span>' +
  (r.why ? '<span class="lp-dlg-why">✦ ' + esc(r.why) + '</span>' : '') + '</span>' +
  (many && r.lang ? '<span class="lp-dlg-lang">' + esc(r.lang.toUpperCase()) + '</span>' : '') +
  '</button></li>';

function render(p) {
  const root = panelEl();
  if (!root) return;
  const d = stateOf(p);
  const status = root.querySelector('[data-dlg-status]');
  const list = root.querySelector('[data-dlg-list]');
  const ai = root.querySelector('[data-dlg-ai]');
  const loading = !d.sources.length && d.loading;
  const many = new Set(d.sources.map((s) => s.lang)).size > 1;
  const shown = d.ai === 'done' && d.aiResults.length ? d.aiResults : d.results;
  let msg = '';
  if (loading) msg = tr('Lecture des sous-titres…');
  else if (!d.sources.length) msg = tr('Aucun sous-titre lisible pour ce titre : la recherche dans les dialogues n’est pas possible.');
  else if (!d.query) msg = tr('Tape une réplique, même approximative, ou décris la scène.');
  else if (!shown.length && d.ai !== 'loading') msg = tr('Aucune réplique trouvée.');
  status.textContent = msg;
  // eslint-disable-next-line laststream/no-html-sink -- textes des sous-titres échappés (hitHtml, highlightHtml)
  list.innerHTML = shown.map((r) => hitHtml(r, many)).join('');
  let aiHtml = '';
  if (d.query && d.sources.length && !isDemo()) {
    if (d.ai === 'loading') aiHtml = '<p class="lp-dlg-ai-note" aria-busy="true">✦ ' + esc(tr('L’IA parcourt les dialogues…')) + '</p>';
    else if (d.ai === 'done' && !d.aiResults.length) aiHtml = '<p class="lp-dlg-ai-note">' + esc(tr('L’IA n’a rien trouvé non plus.')) + '</p>';
    else if (d.ai === 'quota') aiHtml = '<p class="lp-dlg-ai-note">' + esc(tr('Recherche IA indisponible pour aujourd’hui.')) + '</p>';
    else if (d.ai === 'error') aiHtml = '<button type="button" class="lp-chip lp-dlg-ai-btn" data-dlg-ai-go>' + esc(tr('Réessayer avec l’IA')) + '</button>';
    else if (d.ai === 'idle' && wantsAi(d.query, d.results)) aiHtml = '<button type="button" class="lp-chip lp-dlg-ai-btn" data-dlg-ai-go>✦ ' + esc(tr('Chercher avec l’IA (description, autre langue)')) + '</button>';
  }
  // eslint-disable-next-line laststream/no-html-sink -- textes fixes échappés
  ai.innerHTML = aiHtml;
}
