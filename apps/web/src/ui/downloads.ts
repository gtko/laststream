/* Écran #/downloads (ODY-204) : jauge d'espace, téléchargements en cours et terminés, bandeaux hors ligne, erreur et web.
 * Un seul abonnement par visite (libéré par teardownDownloads, appelé par le routeur) ; la liste n'est redessinée que si
 * l'ensemble des identifiants ou des états change, sinon l'avancement est mis à jour en place (largeur, aria-valuenow). */
import { downloadDestination, getDownloads, getSpace, persistStorage, platformAvailability, subscribeDownloads } from '../downloads/service';
import { getWebDestination, setWebDestination } from '../downloads/settings';
import { errorMessage, formatBytes, gauge, itemPercent, itemSubtitle } from '../downloads/viewModel';
import { etaSeconds, formatDuration, formatSpeed, GRAPH_POINTS, graphPaths, SpeedMeter } from '../downloads/speed';
import { webDownloadErrorMessage } from '../downloads/webMessages';
import { moveInQueue } from '../downloads/queue';
import { getShellDownloadFolder } from '../downloads/shellStore';
import { revealShellDownloadFolder } from '../downloads/shellReveal';
import { tmdb } from '../data/lt';
import { folderPickerSupported, forgetSaveFolder, pickSaveFolder, saveFolderName } from '../downloads/webSave';
import { isAndroidApp } from '../data/config';
import { runOnce, TOGGLE_COOLDOWN_MS } from './busy';
import { isShellEnvironment } from '../player/shell';
import { closeSheet, confirmRemove, DL_ICON, itemLabel, itemName, openDoneSheet, openErrorSheet, openSpaceFullSheet, openSheet, pauseItem, paintDlBadges,
  playOffline, resumeItem, retryItem, RING, teardownDownloadControls, visibleItems } from './downloadBtn';
import { isTvDevice } from './device';
import { detailEl, toast } from './dom';
import { focusStorageSettings } from './settings-downloads';
import { teardownFiche } from './fiche';
import { topBar } from './fragments';
import { state } from './state';
import { esc } from './util';
import { intlLocale, t as tr } from '../i18n';
import { IMG } from './constants';
import { ICON } from './icons';
import '../styles/downloads-page.css';
import type { Json } from '../data/lt';

/** Téléchargement tel que le gestionnaire le publie (lu par downloadBtn.ts). */
type Item = Json;
/** État de la visite de l'écran. */
type Visit = {
  unsub: (() => void) | null; items: Item[]; sig: string; loaded: boolean; spaceAt: number; spaceTimer: number; space: Json; token: number;
  persisted: boolean | null; folder: string | null; tick: number; meter: SpeedMeter; location: string | null; reveal: boolean | null;
};

const SPACE_EVERY_MS = 2000;
/** Mesure du débit et du graphe : une fois par seconde tant que l'écran est ouvert. */
const TICK_MS = 1000;
const GRAPH_W = 300;
const GRAPH_H = 96;
const GRAPH_MIN_POINTS = 5;

const isvg = (d: string) => '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + d + '</svg>';
/** Icônes des téléchargements, plus celles propres à cet écran (file, dossier). */
const IC: Record<string, string> = {
  ...DL_ICON,
  up: isvg('<path d="M6 15l6-6 6 6"/>'),
  down: isvg('<path d="M6 9l6 6 6-6"/>'),
  folder: isvg('<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>'),
};

/** Fanart des titres (clé → URL, ou '' quand il n'y en a pas), gardé pour la session. */
const backdrops = new Map<string, string>();

/** Valeur échappée pour un sélecteur d'attribut entre guillemets (jsdom n'a pas `CSS.escape`). */
const attr = (s: string) => String(s).replace(/["\\]/g, '\\$&');

/** État de la visite en cours ; remis à zéro par teardownDownloads. */
const v: Visit = { unsub: null, items: [], sig: '', loaded: false, spaceAt: 0, spaceTimer: 0, space: null, token: 0, persisted: null, folder: null,
  tick: 0, meter: new SpeedMeter(), location: null, reveal: null };

const online = () => (typeof navigator === 'undefined' || navigator.onLine !== false);
/** Vue TV (ODY-234) : mêmes données, rangées navigables à la télécommande (groupes data-nav) et indication des touches. */
const tvNav = () => (isTvDevice() ? ' data-nav' : '');
const isWeb = () => !isAndroidApp() && !isShellEnvironment();
const isSafariLike = () => {
  const ua = (typeof navigator !== 'undefined' && navigator.userAgent) || '';
  return /iPad|iPhone|iPod/.test(ua) || (/Safari\//.test(ua) && !/Chrome|Chromium|CriOS|Edg|Android/.test(ua));
};

// ---------- Rendu ----------
function posterHTML(item: Item) {
  const it = state.byKey && state.byKey.get(item.metaId);
  const name = itemName(item);
  return '<span class="dl-poster" aria-hidden="true">' + (it && it.poster ? '<img src="' + esc(it.poster) + '" alt="" loading="lazy" decoding="async">' : '<span>' + esc(name.slice(0, 1).toUpperCase()) + '</span>') + '</span>';
}

function thumbHTML(item: Item) {
  const it = state.byKey && state.byKey.get(item.metaId);
  const url = backdropOf(item) || (it && it.poster) || '';
  return '<span class="dl-thumb" aria-hidden="true">' + (url ? '<img src="' + esc(url) + '" alt="" loading="lazy" decoding="async">' : '<span>' + esc(itemName(item).slice(0, 1).toUpperCase()) + '</span>') + '</span>';
}

const episodeCode = (item: Item) => (item.season != null && item.episode != null ? 'S' + item.season + ' É' + item.episode : '');

function rowTitle(item: Item) {
  const code = item.state === 'done' ? episodeCode(item) : '';
  return esc(itemName(item)) + (code ? ' <span>' + esc(code) + '</span>' : '');
}

function barHTML(item: Item, lg = false) {
  const p = itemPercent(item);
  return '<div class="dl-bar' + (lg ? ' dl-bar-lg' : '') + (item.state === 'paused' ? ' is-paused' : '') + '" role="progressbar" aria-label="' + esc(tr('Progression de {item}', { item: itemLabel(item) })) + '" aria-valuemin="0" aria-valuemax="100"' +
    (p == null ? ' aria-valuetext="' + tr('Taille inconnue') + '"' : ' aria-valuenow="' + p + '"') + ' data-dl-bar><i style="width:' + (p || 0) + '%"></i></div>';
}

const pillBtn = (cls: string, act: string, label: string, icon: string, ring?: boolean, pct?: number | null) => '<button type="button" class="dl-pill ' + cls + '" data-dl-act="' + act + '" aria-label="' + esc(label) + '">' +
  (ring ? '<svg class="dl-ring" viewBox="0 0 44 44" aria-hidden="true"><circle class="dl-ring-t" cx="22" cy="22" r="19"/><circle class="dl-ring-p" cx="22" cy="22" r="19" stroke-dasharray="' + RING.toFixed(2) +
    '" stroke-dashoffset="' + (RING * (1 - (pct || 0) / 100)).toFixed(2) + '"/></svg>' : '') + '<span class="dl-ic">' + IC[icon] + '</span></button>';
const iconBtn = (act: string, label: string, icon: string, disabled = false) => '<button type="button" class="dl-ibtn" data-dl-act="' + act + '" aria-label="' + esc(label) + '"' + (disabled ? ' disabled' : '') + '>' + IC[icon] + '</button>';

/** Message d'erreur : dans le navigateur, celui qui explique la cause propre au web (CORS, navigation privée…). */
const errText = (item: Item) => {
  const code = item.error ? item.error.code : 'resolve_failed';
  return isWeb() ? webDownloadErrorMessage(code) : errorMessage(code);
};

/** Fiche de la copie : qualité, langues, source (addon ou débrideur) et nom du fichier, quand on les connaît. */
function copyInfo(item: Item) {
  const src = item.source || {};
  const ref = src.ref;
  const copy = src.copies && src.copies[0];
  const source = ref && ref.match && ref.match.addon ? ref.match.addon : copy ? tr('Débrideur') : '';
  const filename = item.filename || (ref && ref.match && ref.match.filename) || (copy && copy.filename) || '';
  const langs = Array.isArray(src.langs) && src.langs.length ? src.langs.map((l: unknown) => String(l).toUpperCase()).join(' · ') : '';
  const size = item.bytesTotal || item.estimatedSize || (ref && ref.match && ref.match.size) || (copy && copy.size) || 0;
  return { quality: src.quality || '', langs, source, filename, size };
}

/** Sous-titre d'une ligne : avancement et qualité ; pour un terminé, date de fin, taille et qualité. */
function rowSub(item: Item) {
  const info = copyInfo(item);
  if (item.state === 'done') return [tr('Terminé {when}', { when: whenLabel(item.updatedAt) }), info.size ? formatBytes(info.size) : '', info.quality].filter(Boolean).join(' · ');
  return [itemSubtitle(item), info.quality].filter(Boolean).join(' · ');
}

const timeFmt = () => new Intl.DateTimeFormat(intlLocale(), { hour: '2-digit', minute: '2-digit' });
const dayFmt = () => new Intl.DateTimeFormat(intlLocale(), { day: 'numeric', month: 'short' });
/** « aujourd’hui à 20:41 », « hier à 08:02 », « 28 nov. à 22:15 ». */
function whenLabel(ts: number) {
  if (!ts) return '—';
  const d = new Date(ts);
  const time = timeFmt().format(d);
  const today = new Date();
  const start = new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime();
  if (ts >= start) return tr('aujourd’hui à {time}', { time });
  if (ts >= start - 86_400_000) return tr('hier à {time}', { time });
  return tr('{day} à {time}', { day: dayFmt().format(d), time });
}

/** Emplacement des fichiers, en clair : chemin de la coque, dossier choisi sur le web, ou stockage de l'app. */
function locationLabel() {
  if (isShellEnvironment()) return v.location || tr('Dossier de téléchargement de l’app');
  if (isAndroidApp()) return tr('Mémoire de l’appareil (dossier privé de l’app)');
  if (downloadDestination() === 'device') return v.folder ? tr('Dossier « {name} »', { name: v.folder }) : tr('Dossier Téléchargements du navigateur');
  return tr('Stockage du navigateur (hors connexion)');
}

const locationHTML = () => esc(locationLabel()).replace(/[\\/]/g, '$&<wbr>');

const revealBtn = () => (isShellEnvironment() && v.reveal !== false
  ? '<button type="button" class="btn btn-ghost dl-reveal" data-dl-act="reveal">' + IC.folder + '<span>' + tr('Ouvrir le dossier') + '</span></button>' : '');

const TMDB_KEY = /^(movie|tv):(\d+)$/;
const imageNode = (url: string) => {
  const img = document.createElement('img');
  img.alt = '';
  img.decoding = 'async';
  img.src = url;
  return img;
};

function paintBackdrop(key: string, url: string) {
  const ids = new Set(visibleItems(v.items).filter((it: Item) => it.metaId === key).map((it: Item) => it.id));
  detailEl.querySelectorAll<HTMLElement>('[data-dl-row]').forEach((row) => {
    if (!ids.has(row.dataset.dlRow || '')) return;
    const bg = row.querySelector('.dl-hero-bg, .dl-thumb');
    if (!bg) return;
    bg.replaceChildren(imageNode(url));
    bg.classList.remove('no-img');
  });
}

function backdropOf(item: Item): string {
  const key = String(item.metaId || '');
  const known = backdrops.get(key);
  if (known !== undefined) return known;
  const it = state.byKey && state.byKey.get(key);
  if (it && it.backdrop) { backdrops.set(key, it.backdrop); return it.backdrop; }
  const m = TMDB_KEY.exec(key);
  if (!m || !online()) return '';
  backdrops.set(key, '');
  const token = v.token;
  Promise.resolve().then(() => tmdb(m[1] + '/' + m[2])).then((raw) => {
    const url = raw && raw.backdrop_path ? IMG('w1280', raw.backdrop_path) : '';
    backdrops.set(key, url);
    if (url && token === v.token) paintBackdrop(key, url);
  }).catch(() => undefined);
  return '';
}

/** Le téléchargement mis en avant : le premier en cours, sinon le premier de la file qui n'est pas en échec. */
function heroOf(queue: Item[]) {
  return queue.find((it) => it.state === 'running') || queue.find((it) => it.state === 'paused' || it.state === 'pending') || null;
}

function heroStateLabel(item: Item) {
  if (item.state === 'running') return tr('Téléchargement en cours');
  if (item.state === 'paused') return item.error ? tr('En pause : {reason}', { reason: errText(item) }) : tr('En pause');
  return tr('En attente');
}

function graphHTML() {
  return '<div class="dl-graph" role="img" aria-label="' + esc(tr('Débit réseau sur la dernière minute')) + '" data-dl-graph>' +
    '<p class="dl-graph-h"><b data-dl-graph-now>0 o/s</b><span>' + tr('Pic : {peak}', { peak: '<span data-dl-graph-peak>0 o/s</span>' }) + '</span></p>' +
    '<svg viewBox="0 0 ' + GRAPH_W + ' ' + GRAPH_H + '" preserveAspectRatio="none" aria-hidden="true"><defs><linearGradient id="dl-graph-g" x1="0" y1="0" x2="0" y2="1">' +
      '<stop offset="0" stop-color="var(--accent)" stop-opacity="0.35"/><stop offset="1" stop-color="var(--accent)" stop-opacity="0"/></linearGradient></defs>' +
      '<path class="dl-graph-a" d="" fill="url(#dl-graph-g)" data-dl-graph-a/><path class="dl-graph-l" d="" data-dl-graph-l/></svg></div>';
}

function heroHTML(item: Item, off: boolean) {
  const label = itemLabel(item);
  const info = copyInfo(item);
  const s = item.state;
  const p = itemPercent(item);
  const ep = episodeCode(item);
  const acts = (s === 'running' ? '<button type="button" class="btn btn-primary" data-dl-act="pause">' + DL_ICON.pause + '<span>' + tr('Mettre en pause') + '</span></button>'
    : s === 'paused' ? '<button type="button" class="btn btn-primary" data-dl-act="resume">' + DL_ICON.play + '<span>' + tr('Reprendre') + '</span></button>' : '') +
    '<button type="button" class="btn btn-ghost" data-dl-act="remove" aria-label="' + esc(tr('Annuler le téléchargement de {label}', { label })) + '">' + tr('Annuler') + '</button>';
  const facts = [info.quality, item.bytesTotal || !info.size ? '' : formatBytes(info.size), info.langs, info.source].filter(Boolean);
  const since = (item.startedAt ? tr('Commencé') : tr('Ajouté')) + ' ' + whenLabel(item.startedAt || item.createdAt);
  const bg = backdropOf(item);
  return '<section class="dl-hero is-' + s + (off ? ' is-na' : '') + '" aria-labelledby="dl-hero-t" data-dl-row="' + esc(item.id) + '" data-dl-hero data-nav>' +
    '<div class="dl-hero-bg' + (bg ? '' : ' no-img') + '" aria-hidden="true">' + (bg ? '<img src="' + esc(bg) + '" alt="" decoding="async">' : '') + '</div>' +
    '<div class="dl-hero-main">' +
      '<p class="dl-hero-k"><b data-dl-hero-state>' + esc(heroStateLabel(item)) + '</b> <span data-dl-stat="start">' + esc(since) + '</span></p>' +
      '<h2 class="dl-hero-t" id="dl-hero-t">' + esc(itemName(item)) + (ep ? ' <span>' + esc(ep) + '</span>' : '') + '</h2>' +
      (facts.length ? '<p class="dl-facts">' + facts.map((f) => '<span>' + esc(f) + '</span>').join('') + '</p>' : '') +
      (info.filename ? '<p class="dl-file" title="' + esc(info.filename) + '">' + esc(info.filename) + '</p>' : '') +
      '<div class="dl-hero-acts">' + acts + '</div>' +
    '</div>' + (s === 'running' ? graphHTML() : '') +
    '<div class="dl-hero-prog">' + barHTML(item, true) + '<div class="dl-hero-pct"><p><b data-dl-pct>' + (p == null ? '—' : p + ' %') + '</b> <span data-dl-sub>' + esc(itemSubtitle(item)) + '</span></p>' +
      (s === 'running' ? '<p class="dl-hero-own" data-dl-own hidden>' + tr('Débit') + ' <b data-dl-stat="rate">…</b></p><p>' + tr('Temps restant') + ' <b data-dl-stat="eta">' + tr('Calcul…') + '</b></p>' : '') + '</div></div>' +
  '</section>';
}

function rowHTML(item: Item, off: boolean, pos?: { first: boolean; last: boolean } | null) {
  const label = itemLabel(item);
  const s = item.state;
  const p = itemPercent(item);
  let extra = '';
  let acts = '';
  if (s === 'running' || s === 'paused') extra = barHTML(item);
  if (s === 'error') extra = '<p class="dl-err">' + esc(errText(item)) + '</p>';
  if (s === 'pending') extra = '<span class="dl-tag">' + DL_ICON.clock + tr('En attente') + '</span>';
  if (s === 'running') acts = pillBtn('is-running', 'pause', tr('Mettre en pause {label}', { label }), 'pause', true, p) + iconBtn('remove', tr('Annuler le téléchargement de {label}', { label }), 'x');
  else if (s === 'paused') acts = pillBtn('is-resume', 'resume', tr('Reprendre {label}', { label }), 'play') + iconBtn('remove', tr('Annuler le téléchargement de {label}', { label }), 'x');
  else if (s === 'pending') acts = pillBtn('is-pending', 'remove', tr('Annuler l’attente : {label}', { label }), 'clock');
  else if (s === 'error') acts = pillBtn('is-error', 'error', tr('Erreur : {label}, réessayer ou voir le détail', { label }), 'alert') + iconBtn('remove', tr('Supprimer {label}', { label }), 'x');
  else acts = '<button type="button" class="btn btn-ghost btn-sm dl-play" data-dl-act="play" aria-label="' + esc(tr('Lire {label}', { label })) + '">' + DL_ICON.play + '<span>' + tr('Lire') + '</span></button>' +
    '<button type="button" class="dl-ibtn dl-more" data-dl-act="more" aria-haspopup="dialog" aria-label="' + esc(tr('Plus d’actions pour {label}', { label })) + '">' + DL_ICON.more + '</button>';
  // Place dans la file : monter / descendre (bureau, TV) ; l'ordre décide du prochain téléchargement lancé.
  const order = pos ? '<div class="dl-order" role="group" aria-label="' + esc(tr('Place de {label} dans la file', { label })) + '">' +
    iconBtn('up', tr('Monter {label} dans la file', { label }), 'up', pos.first) + iconBtn('down', tr('Descendre {label} dans la file', { label }), 'down', pos.last) + '</div>' : '';
  const sub = rowSub(item);
  const speed = s === 'running' ? '<span class="dl-speed" data-dl-speed></span>' : '';
  return '<li class="dl-row is-' + s + (off && s !== 'done' ? ' is-na' : '') + '" data-dl-row="' + esc(item.id) + '" data-nav>' + order + (s === 'done' ? thumbHTML(item) : posterHTML(item)) +
    '<div class="dl-meta"><p class="dl-ttl">' + rowTitle(item) + '</p>' +
    '<p class="dl-sub"><span data-dl-sub>' + esc(sub) + '</span>' + speed + '</p>' + extra + '</div>' +
    '<div class="dl-acts">' + acts + '</div></li>';
}

const section = (id: string, title: string, items: Item[], off: boolean, queue?: Item[] | null) => (items.length
  ? '<section class="dl-sec" aria-labelledby="' + id + '"><h2 class="dl-sec-t" id="' + id + '">' + esc(title) + ' <span>(' + items.length + ')</span></h2><ul class="dl-list">' +
    items.map((it) => rowHTML(it, off, queue ? { first: queue.indexOf(it) <= 0, last: queue.indexOf(it) === queue.length - 1 } : null)).join('') + '</ul></section>'
  : '');

function bannersHTML(items: Item[]) {
  const out = [];
  if (!online()) {
    out.push('<div class="dl-banner is-offline" role="status" data-dl-offline>' + DL_ICON.wifiOff + '<span>' + tr('Hors connexion — seuls tes téléchargements sont disponibles.') + '</span></div>');
  }
  const errs = items.filter((it) => it.state === 'error');
  if (errs.length) {
    out.push('<div class="dl-banner is-err" role="alert"' + tvNav() + '>' + DL_ICON.alert + '<p>' + tr('{v} Les fichiers déjà reçus sont conservés.', { v: esc(errs.length === 1 ? tr('1 téléchargement a échoué.') : tr('{length} téléchargements ont échoué.', { length: errs.length })) }) + '</p><button type="button" class="btn btn-sm dl-btn-d" data-dl-act="retry-all">' + tr('Tout réessayer') + '</button></div>');
  }
  if (isWeb() && items.some((it) => it.state === 'running' || it.state === 'pending')) {
    out.push('<div class="dl-banner is-err" role="status">' + DL_ICON.alert + '<span>' + tr('Garde cet onglet ouvert : les téléchargements s’arrêtent si tu le fermes.') + '</span></div>');
  }
  return out.join('');
}

/** Navigateur web : où vont les téléchargements (LAST-498). « Sur cet appareil » par défaut, dossier choisi sur Chrome/Edge. */
function destinationCardHTML() {
  const dest = getWebDestination();
  const opt = (value: string, title: string, sub: string) => '<button type="button" class="dl-opt" role="radio" aria-checked="' + (dest === value) + '" data-dl-act="dest-' + value + '">' +
    '<span class="dl-rad" aria-hidden="true"></span><span class="dl-opt-t"><span class="dl-opt-l">' + esc(title) + '</span><span class="dl-opt-s">' + esc(sub) + '</span></span></button>';
  let detail = '';
  if (dest === 'device') {
    if (!folderPickerSupported()) {
      detail = '<p class="dl-card-p">' + tr('Les fichiers vont dans le dossier de téléchargements du navigateur. Choisir un dossier n’est possible qu’avec Chrome ou Edge sur ordinateur.') + '</p>';
    } else if (v.folder) {
      detail = '<p class="dl-card-p">' + tr('Dossier : <b>{folder}</b>', { folder: esc(v.folder) }) + '</p><div class="dl-card-acts" data-nav>' +
        '<button type="button" class="btn btn-ghost btn-sm" data-dl-act="folder-pick">' + tr('Changer de dossier') + '</button>' +
        '<button type="button" class="btn btn-ghost btn-sm" data-dl-act="folder-forget">' + tr('Utiliser le dossier du navigateur') + '</button></div>';
    } else {
      detail = '<p class="dl-card-p">' + tr('Aucun dossier choisi : les fichiers vont dans le dossier de téléchargements du navigateur.') + '</p><div class="dl-card-acts" data-nav>' +
        '<button type="button" class="btn btn-primary btn-sm" data-dl-act="folder-pick">' + tr('Choisir un dossier') + '</button></div>';
    }
    detail += '<p class="dl-card-p dl-card-note">' + tr('Les hébergeurs qui interdisent la lecture par la page (AllDebrid) passent toujours par les téléchargements du navigateur.') + '</p>';
  }
  return '<section class="dl-card dl-dest" aria-labelledby="dl-dest-t"><p class="dl-card-h" id="dl-dest-t">' + DL_ICON.disk + tr('Où enregistrer') + '</p>' +
    '<div class="dl-dest-opts" role="radiogroup" aria-labelledby="dl-dest-t" data-nav>' +
    opt('device', tr('Sur cet appareil'), tr('Un fichier vidéo, lisible avec ton lecteur habituel')) +
    opt('app', tr('Dans l’app, hors connexion'), tr('Seuls les hébergeurs qui l’autorisent fonctionnent (pas AllDebrid)')) + '</div>' + detail + '</section>';
}

function webCardsHTML() {
  if (!isWeb()) return '';
  if (downloadDestination() === 'device') return destinationCardHTML();
  const persist = v.persisted === true ? ''
    : '<section class="dl-card dl-persist" aria-labelledby="dl-persist-t"><p class="dl-card-h" id="dl-persist-t">' + DL_ICON.lock + tr('Stockage persistant') + '</p>' +
      '<p class="dl-card-p">' + tr('Sans lui, le navigateur peut effacer les vidéos téléchargées quand l’espace manque. Active-le pour les garder.') + '</p>' +
      '<button type="button" class="btn btn-primary btn-sm" data-dl-act="persist">' + tr('Activer le stockage persistant') + '</button></section>';
  const safari = isSafariLike()
    ? '<div class="dl-banner is-info">' + DL_ICON.info + '<p>' + tr('<b>Safari et iOS.</b> Sur iPhone et iPad, Safari peut supprimer les fichiers après 7 jours sans visite. Ouvre l’app de temps en temps, ou installe-la sur l’écran d’accueil.') + '</p></div>'
    : '';
  return destinationCardHTML() + persist + safari;
}

function spaceCardHTML() {
  return '<section class="dl-card dl-space" aria-label="' + tr('Espace de stockage') + '" data-dl-space>' +
    '<div class="dl-space-h"' + tvNav() + '><p class="dl-space-free" data-dl-space-free hidden></p><p class="dl-space-l" data-dl-space-l>' + tr('Espace utilisé…') + '</p>' +
      '<a class="dl-ibtn" href="#/settings" data-dl-act="storage-settings" aria-label="' + tr('Réglages de stockage') + '" title="' + tr('Réglages de stockage') + '">' + ICON.gear + '</a></div>' +
    '<div class="dl-bar dl-bar-lg" role="progressbar" aria-label="' + tr('Espace utilisé') + '" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0" data-dl-space-bar><i style="width:0%"></i></div>' +
    '<p class="dl-space-n" data-dl-space-n hidden></p>' +
    '<div class="dl-space-f"' + tvNav() + '><p class="dl-space-where" data-dl-where>' + IC.folder + '<span>' + locationHTML() + '</span></p>' + revealBtn() + '</div></section>';
}

function headActionsHTML(items: Item[]) {
  const queue = items.filter((it) => it.state !== 'done' && it.state !== 'error');
  const active = queue.length > 1 && queue.some((it) => it.state !== 'paused');
  const paused = queue.length > 1 && !active;
  return (active ? '<button type="button" class="btn btn-ghost btn-sm" data-dl-act="pause-all">' + DL_ICON.pause + '<span>' + tr('Tout mettre en pause') + '</span></button>'
    : paused ? '<button type="button" class="btn btn-ghost btn-sm" data-dl-act="resume-all">' + DL_ICON.play + '<span>' + tr('Tout reprendre') + '</span></button>' : '') +
    (items.length ? '<button type="button" class="btn btn-sm dl-clear" data-dl-act="remove-all">' + tr('Tout supprimer') + '</button>' : '');
}

const shell = (inner: string, actions = '') => topBar(false) +
  '<article class="svc-page dl-page" aria-labelledby="svc-title"><header class="dl-head"><h1 class="dl-h1" id="svc-title" tabindex="-1">' + tr('Téléchargements') + '</h1>' +
  '<div class="dl-head-acts" data-nav data-dl-head>' + actions + '</div></header><div class="dl-body" data-dl-body>' + inner + '</div>' + (isTvDevice() ? '<p class="dl-tv-hint" aria-hidden="true">' + tr('OK : choisir · Retour : fermer') + '</p>' : '') + '</article>';

const emptyHTML = () => '<div class="dl-state"><span class="dl-state-ic" aria-hidden="true">' + DL_ICON.dl + '</span><h2>' + tr('Rien de téléchargé') + '</h2>' +
  '<p>' + (isWeb() && downloadDestination() === 'device' ? tr('Télécharge un film ou un épisode depuis sa fiche : le fichier est enregistré sur cet appareil.')
    : tr('Télécharge un film ou un épisode depuis sa fiche pour le regarder sans connexion.')) + '</p><div data-nav><a class="btn btn-primary" href="#/">' + tr('Parcourir le catalogue') + '</a></div></div>';

const loadingHTML = () => '<p class="sr-only" role="status">' + tr('Chargement des téléchargements…') + '</p><div class="dl-sk" aria-hidden="true"><span class="sk sk-line"></span>' +
  '<span class="sk dl-sk-row"></span><span class="sk dl-sk-row"></span><span class="sk dl-sk-row"></span></div>';

function stateHTML(icon: string, title: string, text: string, action = '') {
  return '<div class="dl-state" role="' + (action ? 'alert' : 'status') + '"><span class="dl-state-ic" aria-hidden="true">' + (DL_ICON as Record<string, string>)[icon] + '</span><h2>' + esc(title) + '</h2><p>' + esc(text) + '</p>' +
    (action ? '<div data-nav>' + action + '</div>' : '') + '</div>';
}

/** Signature de la liste : redessin complet seulement si elle change. */
const signature = (items: Item[]) => items.map((it) => it.id + ':' + it.state + (it.error ? ':' + it.error.code : '')).join('|') + '|' + online() + '|' + v.persisted + '|' + v.folder + '|' + downloadDestination() +
  '|' + v.location + '|' + v.reveal;

function renderList() {
  const body = detailEl.querySelector<HTMLElement>('[data-dl-body]');
  const head = detailEl.querySelector<HTMLElement>('[data-dl-head]');
  if (!body) return;
  const items = visibleItems(v.items);
  v.sig = signature(items);
  // Le focus est rendu au même geste de la même ligne après redessin (clavier, télécommande).
  const a = document.activeElement as HTMLElement | null;
  const keep = a && body.contains(a) ? { row: a.closest<HTMLElement>('[data-dl-row]')?.dataset.dlRow, act: a.dataset.dlAct } : null;
  const keepHead = a && head && head.contains(a) ? a.dataset.dlAct : null; // l'en-tête est redessiné aussi : son focus est rendu
  const off = !online();
  const queue = items.filter((it: Item) => it.state !== 'done');
  const hero = heroOf(queue);
  const rest = queue.filter((it: Item) => it !== hero);
  // Historique : le plus récent d'abord.
  const done = items.filter((it: Item) => it.state === 'done').sort((x: Item, y: Item) => y.updatedAt - x.updatedAt);
  // Web « Sur cet appareil » sans téléchargement dans l'app : la jauge de l'espace de l'app ne dit rien d'utile.
  const space = isWeb() && downloadDestination() === 'device' && !items.length ? '' : spaceCardHTML();
  // Ordre de lecture (et de la télécommande) : bannière, file, historique, puis espace et réglages du stockage.
  const lists = section('dl-s-run', tr('File d’attente'), rest, off, queue.length > 1 ? queue : null) +
    section('dl-s-done', off ? tr('Disponibles hors connexion') : tr('Terminés'), done, off);
  const main = items.length ? lists : emptyHTML();
  const side = space + webCardsHTML();
  body.innerHTML = bannersHTML(items) + (hero ? heroHTML(hero, off) : '') + // eslint-disable-line laststream/no-html-sink -- gabarits de l’écran, textes échappés par esc()
    '<div class="dl-cols' + (main && side ? '' : ' is-solo') + '">' + (main ? '<div class="dl-main">' + main + '</div>' : '') + (side ? '<div class="dl-side">' + side + '</div>' : '') + '</div>';
  if (head) head.innerHTML = headActionsHTML(items); // eslint-disable-line laststream/no-html-sink -- gabarits de l’écran, textes échappés par esc()
  paintSpace();
  paintLive();
  if (isTvDevice() && !body.contains(document.activeElement)) {
    // Télécommande : le focus arrive sur la première action, sinon les flèches n'ont aucun point de départ.
    const first = body.querySelector<HTMLElement>('[data-dl-row] [data-dl-act]') || body.querySelector<HTMLElement>('[data-nav] button, [data-nav] a[href]');
    if (first) first.focus({ preventScroll: true });
  }
  if (keepHead && head) {
    const t = head.querySelector<HTMLElement>('[data-dl-act="' + keepHead + '"]') || head.querySelector<HTMLElement>('button');
    if (t) t.focus({ preventScroll: true });
  }
  if (keep && keep.row) {
    const row = body.querySelector('[data-dl-row="' + attr(keep.row) + '"]');
    const t = row && (row.querySelector<HTMLElement>('[data-dl-act="' + keep.act + '"]') || row.querySelector<HTMLElement>('button'));
    if (t) t.focus({ preventScroll: true });
  }
}

/** Avancement en place : barres, anneaux et sous-titres, sans toucher au reste. */
function updateInPlace() {
  visibleItems(v.items).forEach((item: Item) => {
    if (item.state !== 'running' && item.state !== 'paused') return;
    const row = detailEl.querySelector('[data-dl-row="' + attr(item.id) + '"]');
    if (!row) return;
    const p = itemPercent(item);
    const bar = row.querySelector('[data-dl-bar]');
    if (bar && p != null) {
      if (bar.getAttribute('aria-valuenow') !== String(p)) {
        bar.setAttribute('aria-valuenow', String(p));
        bar.removeAttribute('aria-valuetext');
        (bar.firstElementChild as HTMLElement).style.width = p + '%';
      }
    }
    const ring = row.querySelector('.dl-ring-p');
    if (ring) ring.setAttribute('stroke-dashoffset', (RING * (1 - (p || 0) / 100)).toFixed(2));
    const pct = row.querySelector('[data-dl-pct]');
    if (pct && p != null) pct.textContent = p + ' %';
    const sub = row.querySelector('[data-dl-sub]');
    const text = row.hasAttribute('data-dl-hero') ? itemSubtitle(item) : rowSub(item);
    if (sub && text && sub.textContent !== text) sub.textContent = text;
  });
}

/** Mesure du débit (une fois par seconde) : octets reçus par les téléchargements en cours. */
function tick() {
  const active = new Map();
  for (const it of visibleItems(v.items)) if (it.state === 'running') active.set(it.id, it.bytesDone || 0);
  v.meter.sample(active, Date.now());
  paintLive();
}

const measuredFrom = (history: readonly number[]) => {
  const i = history.findIndex((rate) => rate > 0);
  return i < 0 ? history.length : i;
};

const setText = (el: Element | null, text: string) => { if (el && el.textContent !== text) el.textContent = text; };

/** Débit, temps restant et graphe : mis à jour en place, sans redessin. */
function paintLive() {
  const hero = detailEl.querySelector<HTMLElement>('[data-dl-hero]');
  const items = visibleItems(v.items);
  if (hero) {
    const item = items.find((it: Item) => it.id === hero.dataset.dlRow);
    if (item && item.state === 'running') {
      const rate = v.meter.rate(item.id);
      setText(hero.querySelector('[data-dl-stat="rate"]'), rate === null ? '…' : formatSpeed(rate));
      const eta = etaSeconds(item.bytesDone, item.bytesTotal, rate);
      setText(hero.querySelector('[data-dl-stat="eta"]'), eta === null ? (item.bytesTotal ? tr('Calcul…') : tr('Taille inconnue')) : formatDuration(eta));
    }
    const own = hero.querySelector<HTMLElement>('[data-dl-own]');
    if (own) own.hidden = items.filter((it: Item) => it.state === 'running').length < 2;
    const graph = hero.querySelector('[data-dl-graph]');
    if (graph) {
      const history = v.meter.history.slice(measuredFrom(v.meter.history));
      const { line, area } = graphPaths(history, GRAPH_W, GRAPH_H);
      const shown = (Math.max(GRAPH_MIN_POINTS, history.length) - 1) / (GRAPH_POINTS - 1) * GRAPH_W;
      graph.querySelector('svg')!.setAttribute('viewBox', (GRAPH_W - shown).toFixed(1) + ' 0 ' + shown.toFixed(1) + ' ' + GRAPH_H);
      graph.querySelector('[data-dl-graph-l]')!.setAttribute('d', line);
      graph.querySelector('[data-dl-graph-a]')!.setAttribute('d', area);
      setText(graph.querySelector('[data-dl-graph-now]'), formatSpeed(v.meter.current()));
      setText(graph.querySelector('[data-dl-graph-peak]'), formatSpeed(v.meter.peak()));
    }
  }
  // Autres téléchargements en cours (deux à la fois par défaut) : débit à côté de l'avancement.
  detailEl.querySelectorAll('.dl-row [data-dl-speed]').forEach((el) => {
    const id = el.closest<HTMLElement>('[data-dl-row]')?.dataset.dlRow;
    const rate = id ? v.meter.rate(id) : null;
    setText(el, rate === null ? '' : formatSpeed(rate));
  });
}

function paintFree(free: HTMLElement | null, available: unknown) {
  if (!free) return;
  free.hidden = typeof available !== 'number';
  if (typeof available !== 'number') return;
  const [before = '', after = ''] = tr('{free} libres sur le disque', { free: '\n' }).split('\n');
  const amount = document.createElement('b');
  amount.textContent = formatBytes(available);
  free.replaceChildren(before, amount, after);
}

function diskShare(s: Json, fallback: number) {
  const disk = s.limit === null && typeof s.available === 'number' ? s.used + s.available : 0;
  return disk > 0 ? (s.used / disk) * 100 : fallback;
}

function paintSpace() {
  const card = detailEl.querySelector<HTMLElement>('[data-dl-space]');
  if (!card) return;
  const s = v.space;
  if (!s) { card.hidden = true; return; }
  card.hidden = false;
  const g = gauge(s);
  const l = card.querySelector('[data-dl-space-l]')!;
  const bar = card.querySelector('[data-dl-space-bar]')!;
  const note = card.querySelector<HTMLElement>('[data-dl-space-n]')!;
  l.textContent = g.usedLabel;
  paintFree(card.querySelector<HTMLElement>('[data-dl-space-free]'), s.available);
  const share = diskShare(s, g.percent);
  bar.setAttribute('aria-valuenow', String(Math.round(share)));
  (bar.firstElementChild as HTMLElement).style.width = share.toFixed(1) + '%';
  bar.classList.toggle('has-use', s.used > 0);
  bar.classList.toggle('is-warn', g.level === 'warn');
  bar.classList.toggle('is-full', g.level === 'full');
  note.hidden = g.level === 'ok';
  note.className = 'dl-space-n is-' + g.level;
  note.innerHTML = g.level === 'full' // eslint-disable-line laststream/no-html-sink -- gabarits de l’écran, textes échappés par esc()
    ? DL_ICON.alert + '<span>' + tr('Espace plein : les téléchargements sont arrêtés.') + '</span><button type="button" class="dl-link" data-dl-act="space-full">' + tr('Libérer de l’espace') + '</button>'
    : g.level === 'warn' ? DL_ICON.alert + '<span>' + tr('Bientôt plein : plus de 90 % de ta limite est utilisé.') + '</span>' : '';
}

/** Espace relu au plus toutes les 2 s, et seulement sur cet écran. */
function refreshSpace(force = false) {
  const now = Date.now();
  const wait = SPACE_EVERY_MS - (now - v.spaceAt);
  if (!force && wait > 0) {
    if (!v.spaceTimer) v.spaceTimer = window.setTimeout(() => { v.spaceTimer = 0; refreshSpace(true); }, wait);
    return;
  }
  v.spaceAt = now;
  const token = v.token;
  getSpace().then((s) => {
    if (token !== v.token) return;
    v.space = s;
    paintSpace();
  }).catch(() => undefined);
}

function onItems(items: readonly Item[] | null) {
  v.items = (items || []) as Item[];
  paintDlBadges(v.items);
  if (!v.loaded) return;
  if (signature(visibleItems(v.items)) !== v.sig) renderList(); else updateInPlace();
  refreshSpace();
}

const onNet = () => { if (v.loaded && state.kind === 'downloads') renderList(); };

// ---------- Cycle de vie ----------
export function teardownDownloads() {
  teardownDownloadControls();
  closeSheet();
  if (v.unsub) v.unsub();
  v.unsub = null;
  clearTimeout(v.spaceTimer);
  v.spaceTimer = 0;
  clearInterval(v.tick);
  v.tick = 0;
  v.meter.reset();
  v.token++;
  v.loaded = false;
  v.sig = '';
  window.removeEventListener('online', onNet);
  window.removeEventListener('offline', onNet);
}

export async function showDownloads() {
  teardownFiche();
  teardownDownloads();
  state.kind = 'downloads';
  document.title = tr('Téléchargements · Laststream');
  const token = v.token;
  const av = platformAvailability();
  if (!av.ok) {
    detailEl.innerHTML = shell(stateHTML('block', tr('Téléchargements indisponibles'), av.reason)); // eslint-disable-line laststream/no-html-sink -- gabarits de l’écran, textes échappés par esc()
    focusTitle();
    return;
  }
  detailEl.innerHTML = shell(loadingHTML()); // eslint-disable-line laststream/no-html-sink -- gabarits de l’écran, textes échappés par esc()
  focusTitle();
  window.addEventListener('online', onNet);
  window.addEventListener('offline', onNet);
  let m: Awaited<ReturnType<typeof getDownloads>> | null = null;
  try { m = await getDownloads(); } catch (_) { m = null; }
  if (token !== v.token) return;
  if (!m) {
    const body = detailEl.querySelector('[data-dl-body]');
    if (body) body.innerHTML = stateHTML('alert', tr('Les téléchargements n’ont pas pu être chargés'), tr('Le stockage de l’appareil ne répond pas. Réessaie dans un instant.'), // eslint-disable-line laststream/no-html-sink -- gabarits de l’écran, textes échappés par esc()
      '<button type="button" class="btn btn-primary" data-dl-act="reload">' + tr('Réessayer') + '</button>');
    return;
  }
  if (isWeb() && folderPickerSupported()) {
    saveFolderName().then((name) => { if (token === v.token && name !== v.folder) { v.folder = name; if (v.loaded) renderList(); } }).catch(() => undefined);
  }
  if (isWeb() && navigator.storage && navigator.storage.persisted) {
    navigator.storage.persisted().then((p) => { if (token === v.token) { v.persisted = p; if (v.loaded) renderList(); } }).catch(() => undefined);
  }
  if (isShellEnvironment()) {
    getShellDownloadFolder().then((f) => { if (token === v.token && f.path !== v.location) { v.location = f.path; if (v.loaded) renderList(); } }).catch(() => undefined);
  }
  v.loaded = true;
  v.tick = window.setInterval(tick, TICK_MS);
  v.unsub = subscribeDownloads(onItems);
  if (!v.sig) renderList(); // la liste courante a déjà été reçue par onItems avant v.loaded : premier rendu
  refreshSpace(true);
}

function focusTitle() {
  const h1 = detailEl.querySelector<HTMLElement>('#svc-title');
  if (h1) h1.focus({ preventScroll: true });
}

const itemById = (id: string) => visibleItems(v.items).find((it: Item) => it.id === id);

function confirmAll(opener: Element) {
  const items = visibleItems(v.items);
  openSheet({
    title: tr('Supprimer tous les téléchargements ?'),
    cls: 'is-center',
    opener,
    render: (body: HTMLElement, close: () => void) => {
      body.innerHTML = '<p class="dl-sheet-p">' + esc(items.length + (items.length > 1 ? ' ' + tr('titres seront effacés') : ' ' + tr('titre sera effacé')) + ' ' + tr('de cet appareil.')) + '</p>' + // eslint-disable-line laststream/no-html-sink -- gabarits de l’écran, textes échappés par esc()
        '<div class="dl-sheet-acts"><button type="button" class="btn dl-btn-d" data-dl-yes>' + tr('Tout supprimer') + '</button><button type="button" class="btn btn-ghost" data-dl-close>' + tr('Annuler') + '</button></div>';
      body.querySelector('[data-dl-yes]')!.addEventListener('click', async () => {
        close();
        const m = await getDownloads();
        if (!m) return;
        await Promise.all(items.map((it: Item) => m.remove(it.id).catch(() => undefined)));
        toast(tr('Téléchargements supprimés'));
      });
    },
  });
}

// ---------- Gestes (délégués, limités à la page) ----------
detailEl.addEventListener('click', async (e) => {
  const t = e.target instanceof Element ? e.target.closest<HTMLElement>('[data-dl-act]') : null;
  if (!t || !t.closest('.dl-page')) return;
  const act = t.dataset.dlAct;
  const id = t.closest<HTMLElement>('[data-dl-row]')?.dataset.dlRow;
  const item = id ? itemById(id) : null;
  if (act === 'storage-settings') { e.preventDefault(); e.stopPropagation(); focusStorageSettings(); location.hash = '#/settings/device'; return; }
  e.preventDefault();
  e.stopPropagation();
  if (act === 'reload') { void showDownloads(); return; }
  if (act === 'persist') {
    const ok = await persistStorage();
    v.persisted = ok;
    toast(ok ? tr('Stockage persistant activé') : tr('Le navigateur a refusé le stockage persistant'));
    if (ok) renderList();
    return;
  }
  if (act === 'dest-device' || act === 'dest-app') {
    setWebDestination(act === 'dest-device' ? 'device' : 'app');
    renderList();
    const sel = detailEl.querySelector<HTMLElement>('[data-dl-act="' + act + '"]');
    if (sel) sel.focus({ preventScroll: true });
    return;
  }
  if (act === 'folder-pick') {
    const h = await pickSaveFolder();
    if (h) { v.folder = h.name; toast(tr('Les téléchargements iront dans « {name} »', { name: h.name })); renderList(); }
    return;
  }
  if (act === 'folder-forget') {
    await forgetSaveFolder();
    v.folder = null;
    toast(tr('Les téléchargements iront dans le dossier du navigateur'));
    renderList();
    return;
  }
  if (act === 'space-full') { void openSpaceFullSheet(t); return; }
  if (act === 'reveal') {
    const ok = await revealShellDownloadFolder();
    if (!ok) {
      v.reveal = false;
      toast(tr('Impossible d’ouvrir le dossier : mets l’application à jour, ou ouvre-le depuis l’explorateur.'));
      renderList();
    }
    return;
  }
  if (act === 'retry-all') { runOnce('dl-retry-all', () => visibleItems(v.items).filter((it: Item) => it.state === 'error').forEach((it: Item) => void retryItem(it.id)), { el: t, cooldown: TOGGLE_COOLDOWN_MS }); return; }
  if (act === 'pause-all' || act === 'resume-all') {
    const m = await getDownloads();
    if (m) await runOnce('dl-all', () => { if (act === 'pause-all') m.pauseAll(); else m.resumeAll(); }, { el: t, cooldown: TOGGLE_COOLDOWN_MS });
    return;
  }
  if (act === 'remove-all') { confirmAll(t); return; }
  if (!item) return;
  if (act === 'pause' || act === 'resume') void runOnce('dl-row:' + item.id, () => (act === 'pause' ? pauseItem(item.id) : resumeItem(item.id)), { el: t, cooldown: TOGGLE_COOLDOWN_MS });
  else if (act === 'error') openErrorSheet(item, t, renderList);
  else if (act === 'remove') confirmRemove(item, t, renderList);
  else if (act === 'play') void playOffline(item, t);
  else if (act === 'more') openDoneSheet(item, t, renderList);
  else if (act === 'up' || act === 'down') {
    const m = await getDownloads();
    if (m && moveInQueue(m, item.id, act === 'up' ? -1 : 1)) {
      // Le focus suit la ligne déplacée ; à une extrémité, il passe sur l'autre flèche.
      await new Promise((r) => setTimeout(r, 0));
      const row = detailEl.querySelector('[data-dl-row="' + attr(item.id) + '"]');
      const btn = row && (row.querySelector<HTMLElement>('[data-dl-act="' + act + '"]:not([disabled])') || row.querySelector<HTMLElement>('.dl-order button:not([disabled])'));
      if (btn) btn.focus({ preventScroll: true });
    }
  }
});
