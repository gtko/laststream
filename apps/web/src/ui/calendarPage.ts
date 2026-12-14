/* Page Calendrier des suivis (#/calendar), chargée à la première ouverture (hors du démarrage). */
// Styles du calendrier, chargés avec la page (hors démarrage).
import '../styles/calendar.css';
import { countdownText, isPlaceholderTitle } from './soon';
import {
  type CalEvent, type CalKind, CAL_KINDS, cellPreview, countByKind, dayAriaLabel, dayTitle, dotKinds, eventStatus, eventSubtitle, filterByKinds, groupByDate, hueOf, initials, isoDate,
  kindOfEvent, monthGrid, moveSelection, pickSelectedDate,
} from '../data/calendar';
import { userStore } from '../data/userStore';
import { todayStr } from './dates';
import { detailEl } from './dom';
import { getRemind, teardownFiche } from './fiche';
import { topBar } from './fragments';
import { ICON } from './icons';
import { state } from './state';
import { esc } from './util';
import { t as tr } from '../i18n';
import { loadEvents } from './calendar';
import { VF_CHANGED, withVfEvents, vfNothing, vfWaitingHTML } from './vfWatch';

const root = detailEl as HTMLElement;
type KindDef = (typeof CAL_KINDS)[number];
type GridDay = ReturnType<typeof monthGrid>[number][number];

const MONTHS = ['janvier', tr('février'), 'mars', 'avril', 'mai', 'juin', 'juillet', tr('août'), 'septembre', 'octobre', 'novembre', tr('décembre')];
const DOW = ['lun.', 'mar.', 'mer.', 'jeu.', 'ven.', 'sam.', 'dim.'];
const monthRange = (y: number, m: number) => [isoDate(y, m, 1), isoDate(y, m, new Date(y, m, 0).getDate())];


// ---------- Page ----------
const view = { y: 0, m: 0, mode: 'month', kinds: new Set<string>(CAL_KINDS.map((k) => k.key)), events: [] as CalEvent[], token: 0, sel: '', picked: false, loading: false };


function isEpWatched(e: CalEvent) {
  const m = /S(\d+) É(\d+)(?:–É(\d+))?/.exec(e.label);
  if (!m) return false;
  return userStore.isWatched(e.key, Number(m[1]), Number(m[3] || m[2]));
}

/** Sortie déjà vue (film ou épisode passé), d'après l'historique de visionnage. */
function isSeen(e: CalEvent) {
  if (e.date >= todayStr()) return false;
  if (e.kind === 'movie') return userStore.isWatched(e.key);
  return e.kind === 'episode' && userStore.watchedEpisodes(e.key).length > 0 && /É(\d+)/.test(e.label) && isEpWatched(e);
}

const visibleByDate = () => groupByDate(filterByKinds(view.events, view.kinds));
const kindName = (k: string) => (CAL_KINDS.find((x) => x.key === k) as KindDef).name;

/** Affiche (ou deux initiales sur un dégradé si elle manque ou ne charge pas : repli d'image d'events.js) ; coche si déjà vu. */
function thumbHTML(e: CalEvent, seen: boolean) {
  const src = e.poster ? 'https://image.tmdb.org/t/p/w185' + e.poster : '';
  return '<span class="cal-th cal-k-' + kindOfEvent(e) + (seen ? ' is-seen' : '') + '" style="--h:' + hueOf(e.title) + '"><b aria-hidden="true">' + esc(initials(e.title)) + '</b>' +
    (src ? '<img src="' + esc(src) + '" alt="" loading="lazy" decoding="async">' : '') +
    (seen ? '<span class="cal-check" aria-hidden="true">' + ICON.check + '</span>' : '') + '</span>';
}

function cellHTML(d: GridDay, byDate: Map<string, CalEvent[]>, today: string) {
  const n = Number(d.date.slice(8));
  if (!d.inMonth) return '<div class="cal-day is-out" aria-hidden="true"><span class="cal-hd"><span class="cal-num">' + n + '</span></span></div>';
  const evs = byDate.get(d.date) || [];
  const sel = d.date === view.sel;
  const { shown, more } = cellPreview(evs);
  const dots = dotKinds(evs);
  const first = evs[0];
  return '<button type="button" class="cal-day cal-cell' + (d.date === today ? ' is-today' : '') + (d.date < today ? ' is-past' : '') + (sel ? ' is-sel' : '') +
    '" data-caldate="' + d.date + '"' + (d.date === today ? ' aria-current="date"' : '') + ' aria-pressed="' + sel + '" tabindex="' + (sel ? 0 : -1) + '" aria-label="' + esc(dayAriaLabel(d.date, evs.length)) + '">' +
    '<span class="cal-hd"><span class="cal-num">' + n + '</span>' + (d.date === today && evs.length ? '<span class="cal-tag">' + tr('Ce soir') + '</span>' : '') + '</span>' +
    '<span class="cal-ps">' + shown.map((e) => thumbHTML(e, isSeen(e))).join('') + (more ? '<span class="cal-more">+' + more + '</span>' : '') + '</span>' +
    (first ? '<span class="cal-cap cal-k-' + kindOfEvent(first) + '"><b>' + esc(first.label) + '</b> ' + esc(first.title) + '</span>' : '') +
    '<span class="cal-dots">' + dots.shown.map((k) => '<i class="cal-k-' + k + '"></i>').join('') + (dots.more ? '<b>+</b>' : '') + '</span></button>';
}

function gridHTML() {
  const today = todayStr();
  const byDate = visibleByDate();
  const head = '<div class="cal-dow" aria-hidden="true">' + DOW.map((d) => '<span><i class="cal-dl">' + d + '</i><i class="cal-ds">' + d.charAt(0).toUpperCase() + '</i></span>').join('') + '</div>';
  const cells = monthGrid(view.y, view.m).flat().map((d) => cellHTML(d, byDate, today)).join('');
  return '<div class="cal-gridw" role="group" aria-label="' + MONTHS[view.m - 1] + ' ' + view.y + '" data-nav>' + head + '<div class="cal-cells">' + cells + '</div></div>';
}

/** Action principale d'une sortie : l'épisode lui-même, la fiche du titre, ou la diffusion TV. */
function openAction(e: CalEvent) {
  if (e.kind === 'airing') return { attrs: 'data-showopen="' + esc(e.showId) + '"', text: tr('Voir la diffusion') };
  if (e.kind === 'episode' && e.season && e.episode) return { attrs: 'data-open="' + esc(e.key) + '" data-open-season="' + esc(e.season) + '" data-open-episode="' + esc(e.episode) + '"', text: tr('Ouvrir l’épisode') };
  return { attrs: 'data-open="' + esc(e.key) + '"', text: tr('Ouvrir la fiche') };
}

/** Carte d'une sortie. Panneau : bouton « Ouvrir… » ; agenda : toute la carte cliquable (bouton étendu), la cloche reste un bouton frère. */
function cardHTML(e: CalEvent, agenda: boolean) {
  const today = todayStr();
  const k = kindOfEvent(e);
  const seen = isSeen(e);
  const st = eventStatus(e, today, countdownText);
  const sub = eventSubtitle(e, !isPlaceholderTitle(e.epTitle));
  const act = openAction(e);
  const tip = esc(e.label + ' · ' + e.title);
  const name = esc(act.text + ' : ' + e.title + ', ' + sub);
  const remind = e.date > today && e.kind !== 'airing';
  const on = remind && getRemind().includes(e.key);
  const bell = remind
    ? '<button type="button" class="cal-bell" data-remindkey="' + esc(e.key) + '" aria-pressed="' + on + '" aria-label="' + (on ? tr('Rappel activé :') + ' ' : tr('Me rappeler :') + ' ') + esc(e.title) + '" data-tip="' + (on ? tr('Rappel activé') : tr('Me rappeler')) + '">' + (on ? ICON.check : ICON.bell) + '</button>'
    : '';
  const status = '<span class="cal-st' + (st.hot ? ' hot' : '') + '">' + esc(st.text) + '</span>';
  return '<article class="cal-ev kind-' + e.kind + ' cal-k-' + k + (seen ? ' is-seen' : '') + (agenda ? ' is-agenda' : '') + '">' + thumbHTML(e, seen) +
    (agenda ? '<button type="button" class="cal-hit" ' + act.attrs + ' title="' + tip + '" aria-label="' + name + '"></button>' : '') + '<div class="cal-evx"><span class="cal-evk"><i aria-hidden="true"></i>' + kindName(k) + '</span>' +
    '<span class="cal-evt">' + esc(e.title) + '</span><span class="cal-evs">' + esc(sub) + '</span>' + (seen ? '<span class="sr-only">' + tr('Déjà vu') + '</span>' : '') +
    (agenda
      ? '<div class="cal-row2">' + status + bell + '</div>'
      : status + '<div class="cal-acts"><button type="button" class="cal-go" ' + act.attrs + ' title="' + tip + '" aria-label="' + name + '">' + act.text + '</button>' + bell + '</div>') +
    '</div></article>';
}

/** Panneau du jour sélectionné (à droite de la grille, dessous sur écran étroit). */
function panelHTML() {
  const evs = visibleByDate().get(view.sel) || [];
  return '<div class="cal-ph"><h2>' + esc(dayTitle(view.sel)) + '</h2>' + (view.sel === todayStr() ? '<span class="cal-now">' + tr('Aujourd’hui') + '</span>' : '') + '</div>' +
    (evs.length ? evs.map((e) => cardHTML(e, false)).join('') : '<p class="cal-empty">' + (view.loading ? tr('Chargement…') : tr('Rien de prévu ce jour-là…')) + '</p>') +
    '<p class="cal-legend">' + tr('Choisis un jour pour voir toutes ses sorties. Une affiche grisée = déjà vu.') + '</p>';
}

function monthHTML() {
  return '<div class="cal-month">' + gridHTML() + '<aside class="cal-panel" id="cal-panel" aria-label="' + tr('Détail du jour') + '" data-nav>' + panelHTML() + '</aside></div>';
}

function agendaHTML() {
  const today = todayStr();
  const groups = visibleByDate();
  if (!groups.size) return '<p class="row-msg">' + (view.loading ? tr('Chargement…') : tr('Rien de prévu ce mois-ci pour les titres et personnes que tu suis.')) + '</p>';
  return '<div class="cal-agenda">' + [...groups].map(([date, evs]) => {
    const d = new Date(date + 'T00:00:00');
    return '<section class="cal-ag-day' + (date < today ? ' is-past' : '') + (date === today ? ' is-today' : '') + '"><h3 class="cal-dt">' +
      '<span class="cal-dw" aria-hidden="true">' + DOW[(d.getDay() + 6) % 7] + '</span><b class="cal-dn" aria-hidden="true">' + d.getDate() + '</b>' +
      '<span class="cal-dfull">' + esc(dayTitle(date)) + '</span>' + (date === today ? ' <span class="cal-now">' + tr('Aujourd’hui') + '</span>' : '') + '</h3>' +
      '<div class="cal-ag-list" data-nav>' + evs.map((e) => cardHTML(e, true)).join('') + '</div></section>';
  }).join('') + '</div>';
}

const toolsHTML = () => '<button type="button" class="cal-today" data-caltoday>' + tr('Aujourd’hui') + '</button>' +
  '<div class="cal-seg" role="group" aria-label="' + tr('Affichage') + '">' +
  '<button type="button" data-calmode="month" aria-pressed="' + (view.mode === 'month') + '">' + tr('Mois') + '</button>' +
  '<button type="button" data-calmode="agenda" aria-pressed="' + (view.mode === 'agenda') + '">' + tr('Agenda') + '</button></div>';

function chipHTML(k: KindDef, counts: Record<CalKind, number>) {
  const n = counts[k.key];
  const label = view.loading ? '' : ' aria-label="' + k.label + ', ' + n + (n > 1 ? ' sorties' : ' sortie') + '"';
  return '<button type="button" class="cal-chip cal-k-' + k.key + '" data-calkind="' + k.key + '" aria-pressed="' + view.kinds.has(k.key) + '"' + label + '><i aria-hidden="true"></i>' + k.label +
    (view.loading ? '' : '<em class="cal-n" data-n="' + n + '" aria-hidden="true"></em>') + '</button>';
}

function mainHTML() {
  const counts = countByKind(view.events);
  return '<div class="cal-bar" data-nav><div class="cal-nav">' +
    '<button type="button" class="cal-step" data-calstep="-1" aria-label="' + tr('Mois précédent') + '">' + ICON.back + '</button>' +
    '<h2 class="cal-title" id="cal-title" aria-live="polite">' + MONTHS[view.m - 1] + ' ' + view.y + '</h2>' +
    '<button type="button" class="cal-step" data-calstep="1" aria-label="' + tr('Mois suivant') + '">' + ICON.chev + '</button></div>' +
    '<div class="cal-chips" role="group" aria-label="' + tr('Filtrer par type') + '">' + CAL_KINDS.map((k) => chipHTML(k, counts)).join('') + '</div></div>' +
    vfWaitingHTML() +
    '<div id="cal-body" class="cal-body' + (view.loading ? ' is-loading' : '') + '" aria-busy="' + view.loading + '">' + (view.mode === 'month' ? monthHTML() : agendaHTML()) + '</div>';
}

const FOCUS_ATTRS = ['data-calkind', 'data-calmode', 'data-calstep', 'data-caltoday', 'data-caldate'];

/** Ré-affiche les commandes et le corps en gardant le focus sur la même commande (le HTML est remplacé). */
function rerender() {
  const wrap = root.querySelector('.cal-wrap');
  const tools = root.querySelector('#cal-tools');
  const main = root.querySelector('#cal-main');
  if (!wrap || !tools || !main) return;
  const a = document.activeElement;
  const attr = a instanceof Element && wrap.contains(a) ? FOCUS_ATTRS.find((x) => a.hasAttribute(x)) : '';
  const again = attr ? '[' + attr + '="' + (a as Element).getAttribute(attr) + '"]' : '';
  tools.innerHTML = toolsHTML(); // eslint-disable-line laststream/no-html-sink -- contenu échappé par esc
  main.innerHTML = mainHTML(); // eslint-disable-line laststream/no-html-sink -- contenu échappé par esc
  const n = again && wrap.querySelector<HTMLElement>(again);
  if (n) n.focus({ preventScroll: true });
}

async function loadMonth() {
  const token = ++view.token;
  view.loading = true;
  rerender();
  const [from, to] = monthRange(view.y, view.m);
  let events: CalEvent[] = [];
  try { events = userStore.getFollows().length ? await loadEvents(from, to) : []; } catch (_) { events = []; }
  events = withVfEvents(events, from, to);
  if (token !== view.token || state.kind !== 'calendar') return;
  view.events = events;
  view.loading = false;
  if (!view.picked) view.sel = pickSelectedDate(view.y, view.m, filterByKinds(events, view.kinds), todayStr());
  rerender();
}

/** Change de mois : sélection recalculée (aujourd'hui, sinon 1er jour avec une sortie une fois chargé), données rechargées. */
function gotoMonth(y: number, m: number) {
  view.y = y;
  view.m = m;
  view.events = [];
  view.picked = false;
  view.sel = pickSelectedDate(y, m, [], todayStr());
  loadMonth();
}

/** Sélectionne un jour de la grille : met à jour les cellules et le panneau en place, sans recharger les données. */
function selectDate(date: string, focus: boolean) {
  const same = date === view.sel;
  view.sel = date;
  view.picked = true;
  const body = root.querySelector('#cal-body');
  if (!body || view.mode !== 'month') return;
  if (!same) {
    body.querySelectorAll<HTMLElement>('[data-caldate]').forEach((c) => {
      const on = c.dataset.caldate === date;
      c.classList.toggle('is-sel', on);
      c.setAttribute('aria-pressed', String(on));
      c.tabIndex = on ? 0 : -1;
    });
    const panel = body.querySelector('#cal-panel');
    if (panel) {
      panel.innerHTML = panelHTML(); // eslint-disable-line laststream/no-html-sink -- contenu échappé par esc
      if (!focus && window.matchMedia && window.matchMedia('(max-width: 800px)').matches) panel.scrollIntoView({ block: 'nearest', behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    }
  }
  if (focus) {
    const c = body.querySelector<HTMLElement>('[data-caldate="' + date + '"]');
    if (c) c.focus();
  }
}

export function showCalendar() {
  teardownFiche();
  state.kind = 'calendar';
  document.title = tr('Calendrier · Laststream');
  const now = new Date();
  if (!view.y) { view.y = now.getFullYear(); view.m = now.getMonth() + 1; }
  if (!view.sel || view.sel.slice(0, 7) !== isoDate(view.y, view.m, 1).slice(0, 7)) {
    view.sel = pickSelectedDate(view.y, view.m, view.events, todayStr());
    view.picked = false;
  }
  const empty = !userStore.getFollows().length && vfNothing();
  root.innerHTML = topBar(false) + // eslint-disable-line laststream/no-html-sink -- contenu échappé par esc
    '<article class="svc-page cal-page" aria-labelledby="svc-title"><div class="cal-wrap"><header class="cal-top"><div class="cal-ttl">' +
    '<h1 id="svc-title" tabindex="-1">' + tr('Calendrier') + '</h1><p class="cal-sub">' + tr('Les sorties de ce que tu suis') + '</p></div>' +
    (empty ? '' : '<div class="cal-tools" id="cal-tools" data-nav></div>') + '</header>' +
    (empty ? '<p class="row-msg">' + tr('Tu ne suis encore rien. Utilise « Suivre » sur une fiche, une affiche ou une personnalité pour la retrouver ici.') + '</p>' : '<div class="cal-main" id="cal-main"></div>') +
    '</div></article>';
  const h1 = root.querySelector<HTMLElement>('#svc-title');
  if (h1) h1.focus({ preventScroll: true });
  if (!empty) loadMonth();
}

root.addEventListener('click', (e) => {
  const t = e.target instanceof Element ? e.target : null;
  if (!t || !t.closest('.cal-wrap')) return;
  const step = t.closest<HTMLElement>('[data-calstep]');
  if (step) {
    const d = new Date(view.y, view.m - 1 + Number(step.dataset.calstep), 1);
    gotoMonth(d.getFullYear(), d.getMonth() + 1);
    return;
  }
  if (t.closest('[data-caltoday]')) {
    const now = new Date();
    if (now.getFullYear() !== view.y || now.getMonth() + 1 !== view.m) { gotoMonth(now.getFullYear(), now.getMonth() + 1); return; }
    selectDate(todayStr(), false);
    const g = root.querySelector('.cal-ag-day.is-today');
    if (g && typeof g.scrollIntoView === 'function') g.scrollIntoView({ block: 'start' });
    return;
  }
  const mode = t.closest<HTMLElement>('[data-calmode]');
  if (mode) { view.mode = mode.dataset.calmode as string; rerender(); return; }
  const kind = t.closest<HTMLElement>('[data-calkind]');
  if (kind) {
    const k = kind.dataset.calkind as string;
    if (view.kinds.has(k) && view.kinds.size > 1) view.kinds.delete(k); else view.kinds.add(k);
    rerender();
    return;
  }
  const cell = t.closest<HTMLElement>('[data-caldate]');
  if (cell) selectDate(cell.dataset.caldate as string, false);
});

// Clavier sur la grille : flèches (±1 / ±7 jours), Home / End (semaine) déplacent la sélection et le focus.
// Une flèche verticale qui sortirait du mois est laissée à la navigation spatiale globale (groupes `data-nav`, events.js).
root.addEventListener('keydown', (e) => {
  if (e.altKey || e.ctrlKey || e.metaKey || state.kind !== 'calendar') return;
  const cell = e.target instanceof Element ? e.target.closest<HTMLElement>('[data-caldate]') : null;
  if (!cell) return;
  const from = cell.dataset.caldate as string;
  const to = moveSelection(from, e.key, view.y, view.m);
  const vertical = e.key === 'ArrowUp' || e.key === 'ArrowDown';
  if (to === from && (vertical || !['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key))) return;
  e.preventDefault();
  e.stopPropagation();
  if (to !== from) selectDate(to, true);
});

// Attente de VF ajoutée, retirée ou trouvée : la page ouverte se met à jour.
document.addEventListener(VF_CHANGED, () => { if (document.getElementById('cal-main')) loadMonth(); });
