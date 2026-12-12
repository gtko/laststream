/* Réglages > Sources : une seule liste pour la médiathèque (serveurs de médias, sur l'appareil) et les extensions Stremio
 * (configuration du compte), rangée par glisser-déposer, clavier ou menu « … ». Activation par interrupteur, informations
 * lues dans le manifest de l'addon amont, enregistrement automatique (voir setSourcesAutosave). Les lignes de la
 * médiathèque sont dessinées par settings-media.js (chargé à la demande) via setMediaRowRenderer. */
import { getBase, isAndroidApp } from '../data/config';
import { isMask, testSource } from '../data/configApi';
import { connectShell, isShellEnvironment, openExternal } from '../player/shell';
import { checkKey, classifyStreams, isDue, readCheck, writeCheck } from '../data/addonSafety';
import { rememberAddonName } from '../sources/deviceFetch';
import { parseManifestCatalogs } from '../data/addonCatalog';
import { catalogBoxHTML, refreshCatalogs, setCatalogHome, toggleCatalogs } from './addonCatalogSettings';
import { openAddonConfig } from './addonConfig';
import { ICON } from './icons';
import { detailEl, toast } from './dom';
import { esc } from './util';
import { t as tr } from '../i18n';
import { httpFetch } from '../data/network';
import { getServers, setServerOrder } from '../mediaServers/store';
import type { Json } from '../data/lt';
import { rowAttrs } from './sourcesTv';
import { addonKey, isMediaKey, keyId, mergeOrder, moveKey, parseOrder, splitOrder } from '../sources/unifiedOrder';

const TRACKER_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c3 3.2 3 14.8 0 18M12 3c-3 3.2-3 14.8 0 18"/></svg>';
const DEFAULT_NAMES = [tr('Addon amont'), tr('Torznab'), ''];
/** Source du compte (extension ou ancienne source Torznab) avec son état d'affichage. */
type Src = Json;

const TYPE_FR: Record<string, string> = { movie: tr('Films'), series: tr('Séries'), anime: tr('Animés'), tv: 'TV', channel: tr('Chaînes') };

let list: Src[] = [];
const info = new Map<string, Json>();
const safety = new Map<string, string>(); // verdict « torrents seulement » par source (id de session), issu du diagnostic quotidien
let seq = 0;

// ---------- Liste unique (médiathèque + extensions) ----------
const ORDER_KEY = 'laststream.sourcesOrder';
/** Ligne d'un serveur de médias (settings-media.js), une fois ce module chargé. @type {((id: string) => string) | null} */
let mediaRow: ((id: string) => string) | null = null;
/** Enregistrement automatique (settings.js), appelé après chaque changement de la liste. @type {(() => void) | null} */
let autosave: (() => void) | null = null;

/** settings-media.js fournit le contenu des lignes de la médiathèque ; la liste est redessinée avec.
 * @param {(id: string) => string} fn */
export function setMediaRowRenderer(fn: (id: string) => string) {
  mediaRow = fn;
  renderSources();
}

/** settings.js branche ici l'enregistrement de la configuration (plus de bouton « Enregistrer » pour les sources).
 * @param {() => void} fn */
export function setSourcesAutosave(fn: () => void) {
  autosave = fn;
}

function changed() {
  renderSummary();
  if (autosave) autosave();
}

function readOrder() {
  try { return parseOrder(localStorage.getItem(ORDER_KEY)); } catch (_) { return []; }
}

/** Clé stable d'une extension (adresse du manifest) ; une même adresse deux fois reçoit un suffixe. */
function addonKeys() {
  const seen = new Map();
  return list.map((s) => {
    const base = s.type === 'torznab' ? 't:' + (s.baseUrl || s.id) : normalizeManifestUrl(s.url) || 'new:' + s.id;
    const n = seen.get(base) || 0;
    seen.set(base, n + 1);
    return n ? base + '#' + n : base;
  });
}

/** Ordre affiché : clés `m:` (serveurs) et `a:` (extensions), et la table clé → extension. */
function currentOrder() {
  const keys = addonKeys();
  const byKey = new Map(keys.map((k, i) => [addonKey(k), list[i]]));
  return { order: mergeOrder(readOrder(), getServers().map((x) => x.id), keys), byKey };
}

/** Applique un nouvel ordre : extensions (compte), serveurs (appareil), puis enregistre.
 * @param {string[]} next @param {Map<string, any>} byKey */
function applyOrder(next: string[], byKey: Map<string, Src>) {
  try { localStorage.setItem(ORDER_KEY, JSON.stringify(next)); } catch (_) { /* stockage plein : l'ordre reste celui des deux listes */ }
  const split = splitOrder(next);
  list = split.addons.map((k) => byKey.get(addonKey(k))).filter(Boolean);
  setServerOrder(split.media, split.after);
  renderSources();
  changed();
}

/** « 6 sources · 3 activées » en tête de la liste. */
export function boardSummaryHTML() {
  return '<p class="src-summary" id="src-summary" aria-live="polite">' + esc(summaryText()) + '</p>';
}

function summaryText() {
  const servers = getServers();
  const total = servers.length + list.length;
  if (!total) return tr('Aucune source pour l’instant');
  const on = servers.filter((x) => x.enabled).length + list.filter((x) => x.enabled).length;
  return tr('{total} source(s) · {on} activée(s)', { total, on });
}

function renderSummary() {
  const el = detailEl.querySelector('#src-summary');
  if (el) el.textContent = summaryText();
}

// ---------- Manifest ----------
/** `stremio://…` → `https://…` (les autres adresses sont inchangées, espaces retirés). */
export function toHttpsUrl(raw: unknown) {
  return String(raw || '').trim().replace(/^stremio:\/\//i, 'https://');
}

/** `stremio://…` → https, avec ou sans /manifest.json : renvoie l'adresse du manifest (vide si invalide). */
export function normalizeManifestUrl(raw: unknown) {
  let u = toHttpsUrl(raw);
  if (!u) return '';
  if (!/^https?:\/\//i.test(u)) u = 'https://' + u;
  try {
    const url = new URL(u);
    if (!/manifest\.json$/i.test(url.pathname)) url.pathname = url.pathname.replace(/\/+$/, '') + '/manifest.json';
    return url.toString();
  } catch (_) { return ''; }
}

/** Page de configuration d'un addon : le /manifest.json devient /configure (préfixe de config et query gardés). */
export function configureUrl(raw: unknown) {
  const manifest = normalizeManifestUrl(raw);
  if (!manifest) return '';
  const url = new URL(manifest);
  url.pathname = url.pathname.replace(/\/manifest\.json$/i, '/configure');
  return url.toString();
}

/** Nom, version, description, logo, types, présence de la ressource « stream » et de la configuration d'un manifest Stremio. */
export function manifestInfo(m: Json) {
  const resources = Array.isArray(m && m.resources) ? m.resources.map((r: Json) => (typeof r === 'string' ? r : r && r.name)) : [];
  const hints = (m && m.behaviorHints && typeof m.behaviorHints === 'object') ? m.behaviorHints : {};
  return {
    name: String((m && m.name) || ''),
    version: String((m && m.version) || ''),
    desc: String((m && m.description) || ''),
    logo: String((m && (m.logo || m.icon)) || ''),
    types: Array.isArray(m && m.types) ? m.types : [],
    hasStream: resources.includes('stream'),
    configurable: !!(hints.configurable || hints.configurationRequired),
    manifestCatalogs: parseManifestCatalogs(m),
  };
}

async function fetchManifest(url: string) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 8000);
  try {
    const res = await httpFetch(url, { cache: 'no-store', signal: ctrl.signal });
    if (!res.ok) throw new Error(tr('HTTP {status}', { status: res.status }));
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

async function loadInfo(src: Src) {
  const url = normalizeManifestUrl(src.url);
  if (!url) { info.set(src.id, { status: 'unk' }); paintCard(src.id); return; }
  info.set(src.id, { status: 'load' });
  paintCard(src.id);
  let result: Json;
  try {
    const m = manifestInfo(await fetchManifest(url));
    result = { ...m, status: m.hasStream ? 'ok' : 'warn', error: m.hasStream ? '' : tr('Pas de ressource « stream »') };
  } catch (_) {
    // Bloqué par CORS ou injoignable depuis le navigateur : lastAddon teste la source à notre place.
    try {
      const r = await testSource({ type: 'upstream', name: src.name || tr('Source'), url }, getBase());
      result = { name: r.name || '', logo: r.logo || '', version: r.version || '', desc: r.description || '', types: r.types || [], configurable: !!r.configurable, status: r.ok ? 'ok' : 'ko', error: r.ok ? '' : r.error || tr('Source injoignable') };
    } catch (_e) {
      result = { status: 'ko', error: tr('Source injoignable') };
    }
  }
  info.set(src.id, result);
  refreshCatalogs(url, result);
  // Nom du manifest retenu pour les flux que l'appareil récupère lui-même (« via ton appareil »).
  if (result.name) rememberAddonName(url, result.name);
  // Le nom du manifest remplit le champ « Nom » tant que l'utilisateur ne l'a pas modifié.
  if (result.name && (DEFAULT_NAMES.includes(src.name) || src.autoName === src.name)) {
    src.name = result.name;
    src.autoName = result.name;
  }
  paintCard(src.id);
}

// ---------- Modèle ----------
function toModel(s: Json) {
  seq += 1;
  return { ...s, id: 's' + seq, enabled: s.enabled !== false, open: false, autoName: '' };
}

/** Appelé quand la configuration est chargée. */
export function initSources(sources: Json[] | null) {
  list = (sources || []).map(toModel);
  info.clear();
  safety.clear();
  // À l'ouverture de la page : manifest, puis diagnostic « torrents seulement » (au plus une fois par jour et par addon).
  list.forEach((s, i) => { if (s.type === 'upstream' && s.url) setTimeout(() => { void loadInfo(s); void checkDaily(s); }, 150 * i); });
}

/** Nouvelle extension, panneau d'édition ouvert (tuile « Extension Stremio » de « Ajouter une source »). */
export function addSource() {
  syncFromDom();
  const s = toModel({ type: 'upstream', name: tr('Addon amont'), url: '' });
  s.open = true;
  list.push(s);
  renderSources();
  const inp = detailEl.querySelector<HTMLElement>('.src-card[data-srcid="' + s.id + '"] [data-sf]:not([data-sf="name"])');
  if (inp) inp.focus();
}

/** Lit les champs ouverts vers le modèle. */
function syncFromDom() {
  detailEl.querySelectorAll<HTMLElement>('.src-card').forEach((card) => {
    const s = list.find((x) => x.id === card.dataset.srcid);
    if (!s) return;
    card.querySelectorAll<HTMLInputElement>('[data-sf]').forEach((inp) => {
      const f = inp.dataset.sf as string;
      const v = inp.value.trim();
      if (f === 'apiKey') { if (v) s.apiKey = v; } else if (f === 'name') { if (v !== s.name) s.autoName = ''; s.name = v; } else if (f === 'url') s.url = toHttpsUrl(v); else s[f] = v;
    });
  });
}

/** Sources à enregistrer, dans l'ordre de priorité. Les clés masquées sont renvoyées telles quelles (le serveur les conserve). */
export function serializeSources() {
  syncFromDom();
  return list.map((s) => {
    const { id, open, autoName, enabled, ...rest } = s;
    void id; void open; void autoName;
    return enabled ? rest : { ...rest, enabled: false };
  });
}

/** Résultats de « Tester les sources » : mettent à jour les pastilles. */
export function applyTestResults(results: Json[]) {
  results.forEach((r) => {
    const s = list.find((x) => x.name === r.name && x.type === r.type);
    if (!s) return;
    const prev = info.get(s.id) || {};
    info.set(s.id, { ...prev, status: r.ok ? (prev.status === 'warn' ? 'warn' : 'ok') : 'ko', error: r.ok ? prev.error || '' : r.error || tr('échec') });
    paintCard(s.id);
  });
}

// ---------- Rendu ----------
const STATUS_LABEL: Record<string, string> = { ok: tr('Source disponible'), warn: tr('Disponible mais sans ressource « stream »'), ko: tr('Source en erreur'), unk: tr('Pas encore testée'), load: tr('Vérification…') };

function host(u: string) {
  try { return new URL(u).host; } catch (_) { return ''; }
}

function cardParts(s: Src, pos: number) {
  const i = info.get(s.id) || { status: 'unk' };
  const t = s.type === 'torznab';
  const status = i.status || 'unk';
  const name = s.name || i.name || (t ? tr('Ancienne source') : tr('Addon amont'));
  const types = (i.types || []).map((x: string) => TYPE_FR[x] || x).join(', ');
  const sub = t ? tr('Ancienne source (inactive) ·') + ' ' + (host(s.baseUrl) || tr('sans adresse')) : [tr('Extension Stremio'), i.version ? 'v' + i.version : '', types, i.desc].filter(Boolean).join(' · ') || host(s.url);
  const logo = !t && i.logo ? '<img src="' + esc(i.logo) + '" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer">' : t ? TRACKER_ICON : ICON.film;
  return { status, name, sub, logo, err: i.error || '' , pos };
}

/** Vrai pour un addon amont dont le manifest déclare une configuration (behaviorHints.configurable / configurationRequired). */
function isConfigurable(s: Src) {
  return s.type !== 'torznab' && !!configureUrl(s.url) && !!(info.get(s.id) || {}).configurable;
}

/** Adresse copiée par « Copier l’URL » : le manifest d’un addon (ou l’adresse d’une ancienne source, conservée telle quelle). */
function copyTarget(s: Src) {
  return s.type === 'torznab' ? String(s.baseUrl || '') : normalizeManifestUrl(s.url);
}

function headHTML(s: Src, pos: number) {
  const p = cardParts(s, pos);
  const cfg = isConfigurable(s);
  const copy = copyTarget(s);
  return '<span class="src-pos" aria-label="' + tr('Priorité {pos}', { pos }) + '">' + pos + '</span>' +
    '<button type="button" class="src-handle" data-src-handle aria-label="' + tr('Déplacer la source {name} (flèches haut et bas)', { name: esc(p.name) }) + '" title="' + tr('Glisser pour changer la priorité') + '">⋮⋮</button>' +
    '<span class="src-logo' + (s.type === 'torznab' ? ' is-generic' : '') + '">' + p.logo + '</span>' +
    '<span class="src-meta"><strong class="src-name">' + esc(p.name) + '</strong><span class="src-sub">' + esc(p.sub) + '</span></span>' +
    '<span class="src-dot is-' + p.status + '" role="img" aria-label="' + esc(STATUS_LABEL[p.status] + (p.err ? ' : ' + p.err : '')) + '" title="' + esc(STATUS_LABEL[p.status] + (p.err ? ' : ' + p.err : '')) + '"></span>' +
    '<button type="button" class="set-switch" role="switch" data-src-enabled aria-checked="' + (s.enabled ? 'true' : 'false') + '" aria-label="' + esc(tr('Utiliser {name}', { name: p.name })) + '" title="' + (s.enabled ? tr('Activée') : tr('Désactivée')) + '"><span class="set-switch-k"></span></button>' +
    (cfg ? '<button type="button" class="src-cfg" data-src-config aria-label="' + tr('Configurer l’addon {name}', { name: esc(p.name) }) + '" title="' + tr('Configurer l’addon') + '">' + ICON.gear + '</button>' : '') +
    '<span class="ep-menu-wrap"><button type="button" class="src-more" data-src-menu aria-haspopup="menu" aria-expanded="false" aria-label="' + tr('Plus d’actions pour {name}', { name: esc(p.name) }) + '">…</button>' +
    '<span class="ep-menu glass" role="menu" hidden><button type="button" role="menuitem" data-src-edit>' + tr('Modifier') + '</button>' +
    (cfg ? '<button type="button" role="menuitem" data-src-open-config>' + tr('Ouvrir la configuration') + '</button>' : '') +
    (copy ? '<button type="button" role="menuitem" data-src-copy>' + tr('Copier l’URL') + '</button>' : '') +
    '<button type="button" role="menuitem" data-src-up>' + tr('Monter') + '</button><button type="button" role="menuitem" data-src-down>' + tr('Descendre') + '</button>' +
    '<button type="button" role="menuitem" data-src-toggle>' + (s.enabled ? tr('Désactiver') : tr('Activer')) + '</button>' +
    '<button type="button" role="menuitem" data-src-remove>' + tr('Retirer') + '</button></span></span>';
}

function editHTML(s: Src) {
  const f = (label: string, inner: string, hint?: string) => '<label class="tv-field">' + esc(label) + inner + (hint ? '<span class="set-hint">' + esc(hint) + '</span>' : '') + '</label>';
  const mask = isMask(s.apiKey) ? (s.apiKey.last4 ? tr('Enregistrée ({last4})', { last4: s.apiKey.last4 }) : tr('Enregistrée')) : tr('Non définie');
  return f(tr('Nom'), '<input type="text" data-sf="name" value="' + esc(s.name || '') + '">') +
    (s.type === 'torznab'
      ? f(tr('URL Torznab (baseUrl)'), '<input type="url" data-sf="baseUrl" value="' + esc(s.baseUrl || '') + '" placeholder="https://indexeur.exemple/api">') +
        f(tr('Clé API'), '<input type="password" autocomplete="off" data-sf="apiKey" placeholder="' + esc(mask) + '">', tr('Laisse vide pour garder la clé enregistrée.'))
      : f(tr('URL de l’addon amont'), '<input type="text" inputmode="url" data-sf="url" value="' + esc(s.url || '') + '" placeholder="' + tr('https://addon.exemple/manifest.json ou stremio://…') + '">', tr('Le manifest est lu à la saisie : nom, logo et état s’affichent.')) + catalogBoxHTML(normalizeManifestUrl(s.url), info.get(s.id)));
}

function cardHTML(s: Src, pos: number, key: string) {
  const status = (info.get(s.id) || {}).status || 'unk';
  return '<div class="src-card' + (s.enabled ? '' : ' is-off') + (s.open ? ' is-open' : '') + '" role="listitem" data-srcid="' + s.id + '" data-srckey="' + esc(key) + '" data-status="' + status + '">' +
    '<div class="src-head"' + rowAttrs(cardParts(s, pos).name, !!s.enabled) + '>' + headHTML(s, pos) + '</div>' +
    (s.type === 'torznab' ? '' : safetyRow(s.id)) +
    '<div class="src-edit"' + (s.open ? '' : ' hidden') + '>' + editHTML(s) + '</div></div>';
}

/** Aucune source : explique quoi ajouter. */
function emptyHTML() {
  return '<div class="src-empty"><p class="set-row-l">' + tr('Aucune source pour l’instant') + '</p><p class="set-hint">' +
    tr('Ajoute tes films (un dossier, un NAS, Plex, Jellyfin…) ou une extension Stremio avec « Ajouter une source ».') + '</p></div>';
}

/** Ligne d'un serveur de médias : poignée et position, puis le contenu dessiné par settings-media.js.
 */
function mediaCardHTML(id: string, pos: number) {
  const sv = getServers().find((x) => x.id === id);
  if (!sv) return '';
  const inner = mediaRow ? mediaRow(id) : '<div class="ms-item"><div class="ms-head"><span class="src-meta"><strong class="src-name">' + esc(sv.name) + '</strong></span></div></div>';
  return '<div class="src-card src-card-media' + (sv.enabled ? '' : ' is-off') + '" role="listitem" data-srckey="m:' + esc(id) + '">' +
    '<span class="src-pos" aria-label="' + tr('Priorité {pos}', { pos }) + '">' + pos + '</span>' +
    '<button type="button" class="src-handle" data-src-handle aria-label="' + tr('Déplacer la source {name} (flèches haut et bas)', { name: esc(sv.name) }) + '" title="' + tr('Glisser pour changer la priorité') + '">⋮⋮</button>' +
    inner + '</div>';
}

function rowsHTML() {
  const { order, byKey } = currentOrder();
  if (!order.length) return mediaRow ? '' : emptyHTML(); // la grille d'ajout, ouverte d'emblée, suffit
  return order.map((k, i) => (isMediaKey(k) ? mediaCardHTML(keyId(k), i + 1) : cardHTML(byKey.get(k), i + 1, k))).join('');
}

export function sourcesHTML() {
  return '<div id="set-sources" class="src-list" role="list" aria-label="' + tr('Sources, par ordre de priorité') + '">' + rowsHTML() + '</div>' +
    '<p class="set-hint src-order-hint"' + (currentOrder().order.length > 1 ? '' : ' hidden') + '>' + (document.documentElement.dataset.device === 'tv'
      ? tr('Pour chaque titre, on cherche dans cet ordre. OK sur une source : l’activer, la déplacer, la configurer ou la retirer.')
      : tr('Pour chaque titre, on cherche dans cet ordre. Glisse une ligne ou passe par « … » pour la déplacer ; ce qui est placé sous une extension passe après les extensions.')) + '</p>' +
    '<p class="sr-only" id="src-live" aria-live="polite"></p>';
}

/** Redessine toute la liste (les champs ouverts sont relus avant). Exportée : la médiathèque l'appelle quand ses serveurs changent. */
export function renderSources() {
  const box = detailEl.querySelector('#set-sources');
  if (!box) return;
  syncFromDom();
  box.innerHTML = rowsHTML(); // eslint-disable-line laststream/no-html-sink -- gabarits de la liste, textes échappés par esc()
  const hint = box.parentElement?.querySelector<HTMLElement>('.src-order-hint') ?? null;
  if (hint) hint.hidden = currentOrder().order.length < 2;
  renderSummary();
}

/** Met à jour une carte en place (pastille, nom, logo) sans toucher aux champs en cours de saisie. */
function paintCard(id: string) {
  const card = detailEl.querySelector<HTMLElement>('.src-card[data-srcid="' + id + '"]');
  const s = list.find((x) => x.id === id);
  if (!card || !s) return;
  const pos = currentOrder().order.indexOf(card.dataset.srckey as string) + 1;
  const head = card.querySelector('.src-head')!;
  const open = !(card.querySelector('.ep-menu') as HTMLElement).hidden;
  head.innerHTML = headHTML(s, pos); // eslint-disable-line laststream/no-html-sink -- gabarits de la liste, textes échappés par esc()
  if (open) { (head.querySelector('.ep-menu') as HTMLElement).hidden = false; }
  card.dataset.status = (info.get(id) || {}).status || 'unk';
  const cats = card.querySelector('.src-cats');
  if (cats) cats.outerHTML = catalogBoxHTML(normalizeManifestUrl(s.url), info.get(id)); // eslint-disable-line laststream/no-html-sink -- gabarits de la liste, textes échappés par esc()
  const nameInput = card.querySelector<HTMLInputElement>('[data-sf="name"]');
  if (nameInput && document.activeElement !== nameInput) nameInput.value = s.name || '';
}

// ---------- Réordonner ----------
/** Déplace la ligne `key` à l'index `to` de la liste unique.
 */
function move(key: string, to: number) {
  syncFromDom();
  const { order, byKey } = currentOrder();
  const next = moveKey(order, key, to);
  if (next.every((k, i) => k === order[i])) return false;
  applyOrder(next, byKey);
  const dest = next.indexOf(key);
  const live = detailEl.querySelector('#src-live');
  const card = detailEl.querySelector('.src-card[data-srckey="' + CSS.escape(key) + '"] .src-name');
  if (live) live.textContent = ((card && card.textContent) || tr('Source')) + ' ' + tr('déplacée en position {v} sur {length}', { v: (dest + 1), length: next.length });
  return true;
}

const step = (key: string, by: number) => move(key, currentOrder().order.indexOf(key) + by);

function focusHandle(key: string) {
  const el = detailEl.querySelector<HTMLElement>('.src-card[data-srckey="' + CSS.escape(key) + '"] [data-src-handle]');
  if (el) el.focus();
}

let dragId: string | null = null;

detailEl.addEventListener('pointerdown', (e) => {
  const h = e.target instanceof Element && e.target.closest('[data-src-handle]');
  if (h) (h.closest('.src-card') as HTMLElement).draggable = true;
});
detailEl.addEventListener('dragstart', (e) => {
  const card = e.target instanceof Element && e.target.closest<HTMLElement>('.src-card');
  if (!card) return;
  dragId = card.dataset.srckey as string;
  card.classList.add('is-drag');
  if (e.dataTransfer) { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', dragId); }
});
detailEl.addEventListener('dragover', (e) => {
  if (!dragId) return;
  const card = e.target instanceof Element && e.target.closest<HTMLElement>('.src-card');
  if (!card) return;
  e.preventDefault();
  detailEl.querySelectorAll('.src-card.is-over').forEach((c) => c.classList.remove('is-over'));
  if (card.dataset.srckey !== dragId) card.classList.add('is-over');
});
detailEl.addEventListener('drop', (e) => {
  const card = e.target instanceof Element && e.target.closest<HTMLElement>('.src-card');
  if (!dragId || !card) return;
  e.preventDefault();
  const to = currentOrder().order.indexOf(card.dataset.srckey as string);
  const key = dragId;
  dragId = null;
  move(key, to);
});
detailEl.addEventListener('dragend', () => {
  dragId = null;
  detailEl.querySelectorAll<HTMLElement>('.src-card').forEach((c) => { c.classList.remove('is-drag', 'is-over'); c.draggable = false; });
});

// ---------- Configuration de l’addon ----------
/** Page web hors de l’app : navigateur Android du système, sinon nouvel onglet. */
function openWeb(url: string) {
  if (isAndroidApp()) window.open(url, '_system');
  else window.open(url, '_blank', 'noopener');
}

/** Coque Windows : navigateur par défaut via la coque ; repli sur l’ouverture web si la coque ne répond pas. */
function openOutside(url: string) {
  if (!isShellEnvironment()) { openWeb(url); return Promise.resolve(); }
  return connectShell().then((t) => { if (t) openExternal(t, url); else openWeb(url); }, () => openWeb(url));
}

/** Le lien d’installation remplit le champ URL (panneau d’édition ouvert), relit le manifest ; l’enregistrement reste celui de la page. */
async function applyInstallLink(card: Element, s: Src, link: string) {
  const input = card.querySelector<HTMLInputElement>('[data-sf="url"]');
  if (input) input.value = toHttpsUrl(link);
  s.url = toHttpsUrl(link);
  syncFromDom();
  await loadInfo(s);
  const n = card.querySelector<HTMLInputElement>('[data-sf="name"]');
  if (n && s.name) n.value = s.name;
  const i = info.get(s.id) || {};
  changed();
  return { status: i.status === 'ok' || i.status === 'warn' ? i.status : 'ko', error: i.error || '' };
}

/** « Configurer » : avertissement sur la clé du débrideur, puis la page /configure de l’addon dans une fenêtre de l’app. */
function openConfigure(card: Element, s: Src, opener: Element | null) {
  const page = configureUrl(s.url);
  if (!page) return;
  openAddonConfig({
    name: s.name || (info.get(s.id) || {}).name || '',
    page,
    openOutside,
    onApply: (link) => applyInstallLink(card, s, link),
  }, opener);
}

// ---------- Addons « torrents seulement » ----------
const TEST_STREAM = '/stream/movie/tt0133093.json'; // Matrix : un flux de test suffit pour savoir ce que renvoie l’addon

/** Flux de test de l’addon, lu depuis l’app. Ne contacte jamais le débrideur : seul l’addon répond. */
async function probeStreams(manifest: string) {
  const u = new URL(manifest);
  const base = u.origin + u.pathname.replace(/\/manifest\.json$/i, '');
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 8000);
  try {
    const res = await httpFetch(base + TEST_STREAM, { cache: 'no-store', signal: ctrl.signal });
    if (!res.ok) return 'unknown';
    const body = await res.json();
    return classifyStreams(body && body.streams, u.origin);
  } catch (_) {
    return 'unknown'; // CORS, hors ligne ou réponse illisible
  } finally {
    clearTimeout(timer);
  }
}

/** Diagnostic en arrière-plan, à l’ouverture de la page : au plus une fois par jour et par addon (horodatage local). */
async function checkDaily(s: Src) {
  const manifest = normalizeManifestUrl(s.url);
  if (!manifest) return;
  const key = checkKey(manifest);
  const prev = readCheck(key);
  const now = Date.now();
  if (!isDue(prev, now)) { setVerdict(s.id, prev!.verdict); return; }
  // Horodatage posé avant le test : une autre ouverture pendant le test ne le relance pas.
  writeCheck(key, { at: now, verdict: prev ? prev.verdict : 'unknown' });
  const verdict = await probeStreams(manifest);
  writeCheck(key, { at: now, verdict });
  setVerdict(s.id, verdict);
}

function setVerdict(id: string, verdict: string) {
  safety.set(id, verdict);
  paintSafety(id);
}

/** Avertissement d’un addon « torrents seulement » : seul message affiché, avec « Configurer ». */
function safetyHTML() {
  return '<p class="src-safety-line">' + tr('Ne renvoie que des torrents : aucune source lisible') + '</p>' +
    '<div class="src-cfg-actions"><button type="button" class="btn btn-ghost btn-sm" data-safe-config>' + tr('Configurer') + '</button></div>';
}

/** Ligne d’avertissement d’un addon : masquée tant que tout va bien (rien n’est affiché). */
function safetyRow(id: string) {
  const torrents = safety.get(id) === 'torrents';
  return '<div class="src-safety"' + (torrents ? '' : ' hidden') + '>' + (torrents ? safetyHTML() : '') + '</div>';
}

function paintSafety(id: string) {
  const card = detailEl.querySelector('.src-card[data-srcid="' + id + '"]');
  const row = card && card.querySelector('.src-safety');
  if (row) row.outerHTML = safetyRow(id); // eslint-disable-line laststream/no-html-sink -- gabarits de la liste, textes échappés par esc()
}

// ---------- Actions ----------
function closeMenus() {
  detailEl.querySelectorAll<HTMLElement>('.src-card .ep-menu').forEach((m) => { m.hidden = true; });
  detailEl.querySelectorAll('[data-src-menu]').forEach((b) => b.setAttribute('aria-expanded', 'false'));
}

function toggleEnabled(id: string, on: boolean) {
  const s = list.find((x) => x.id === id);
  if (!s) return;
  s.enabled = on;
  const card = detailEl.querySelector<HTMLElement>('.src-card[data-srcid="' + id + '"]');
  if (card) {
    card.classList.toggle('is-off', !on);
    const wasOpen = !(card.querySelector('.ep-menu') as HTMLElement).hidden;
    card.querySelector('.src-head')!.innerHTML = headHTML(s, currentOrder().order.indexOf(card.dataset.srckey as string) + 1); // eslint-disable-line laststream/no-html-sink -- gabarits de la liste, textes échappés par esc()
    if (wasOpen) (card.querySelector('.ep-menu') as HTMLElement).hidden = false;
  }
  changed();
}

detailEl.addEventListener('click', (e) => {
  const t = e.target instanceof Element ? e.target : null;
  if (!t || !t.closest('.set-page')) return;
  const card = t.closest<HTMLElement>('.src-card');
  if (!t.closest('.ep-menu-wrap')) closeMenus();
  if (!card) return;
  const key = card.dataset.srckey as string;
  if (t.closest('[data-src-up]')) { e.preventDefault(); closeMenus(); if (step(key, -1)) focusHandle(key); return; }
  if (t.closest('[data-src-down]')) { e.preventDefault(); closeMenus(); if (step(key, 1)) focusHandle(key); return; }
  const id = card.dataset.srcid;
  if (!id) return; // ligne de la médiathèque : ses actions sont dans settings-media.js
  const menu = t.closest('[data-src-menu]');
  if (menu) {
    e.preventDefault();
    const box = card.querySelector('.ep-menu') as HTMLElement;
    const open = box.hidden;
    closeMenus();
    box.hidden = !open;
    menu.setAttribute('aria-expanded', String(open));
    if (open) box.querySelector('button')!.focus();
    return;
  }
  if (t.closest('[data-src-config], [data-src-open-config], [data-safe-config]')) {
    e.preventDefault();
    closeMenus();
    syncFromDom();
    const s = list.find((x) => x.id === id);
    if (s) openConfigure(card, s, t.closest('[data-src-config], [data-src-open-config], [data-safe-config]'));
    return;
  }
  if (t.closest('[data-src-copy]')) {
    e.preventDefault();
    closeMenus();
    syncFromDom();
    const s = list.find((x) => x.id === id);
    const text = s ? copyTarget(s) : '';
    if (!text) return;
    if (!navigator.clipboard || !navigator.clipboard.writeText) { toast(tr('Copie impossible')); return; }
    navigator.clipboard.writeText(text).then(() => toast(tr('URL copiée')), () => toast(tr('Copie impossible')));
    return;
  }
  if (t.closest('[data-addon-cat]')) { e.preventDefault(); const s = list.find((x) => x.id === id); if (s) toggleCatalogs(t.closest('[data-addon-cat]'), normalizeManifestUrl(s.url), info.get(id)); return; }
  if (t.closest('[data-src-edit]')) {
    e.preventDefault();
    closeMenus();
    const s = list.find((x) => x.id === id);
    syncFromDom();
    s.open = !s.open;
    card.classList.toggle('is-open', s.open);
    (card.querySelector('.src-edit') as HTMLElement).hidden = !s.open;
    if (s.open) { const inp = card.querySelector<HTMLElement>('[data-sf]'); if (inp) inp.focus(); }
    return;
  }
  if (t.closest('[data-src-enabled]')) { e.preventDefault(); const s = list.find((x) => x.id === id); if (s) toggleEnabled(id, !s.enabled); return; }
  if (t.closest('[data-src-toggle]')) {
    e.preventDefault();
    closeMenus();
    const s = list.find((x) => x.id === id);
    toggleEnabled(id, !s.enabled);
    return;
  }
  if (t.closest('[data-src-remove]')) {
    e.preventDefault();
    syncFromDom();
    const s = list.find((x) => x.id === id);
    list = list.filter((x) => x.id !== id);
    info.delete(id);
    safety.delete(id);
    renderSources();
    changed();
    toast(tr('Source retirée : {v}', { v: (s.name || tr('sans nom')) }));
  }
}, true);

detailEl.addEventListener('change', (e) => {
  const t = e.target instanceof Element ? e.target : null;
  if (!t || !t.closest('.src-card')) return;
  const card = t.closest<HTMLElement>('.src-card')!;
  if (t.matches('[data-addon-cat-home]')) { const s = list.find((x) => x.id === card.dataset.srcid); setCatalogHome(t, s ? normalizeManifestUrl(s.url) : ''); return; }
  if (t.matches('[data-sf="url"]')) {
    const s = list.find((x) => x.id === card.dataset.srcid);
    const inp = t as HTMLInputElement;
    const https = toHttpsUrl(inp.value);
    if (https !== inp.value) inp.value = https; // stremio:// → https://
    renderSources(); // nouvelle adresse : nouvelle clé de la ligne dans l'ordre unique
    if (s) loadInfo(s).then(() => { const n = card.querySelector<HTMLInputElement>('[data-sf="name"]'); if (n && s.name) n.value = s.name; changed(); });
    return;
  }
  if (t.matches('[data-sf]')) { syncFromDom(); changed(); }
});

// Clavier sur la poignée : flèches haut / bas déplacent la source.
detailEl.addEventListener('keydown', (e) => {
  const h = e.target instanceof Element && e.target.closest('[data-src-handle]');
  if (!h || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return;
  e.preventDefault();
  e.stopPropagation();
  const key = (h.closest('.src-card') as HTMLElement).dataset.srckey as string;
  if (step(key, e.key === 'ArrowUp' ? -1 : 1)) focusHandle(key);
});

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && detailEl.querySelector('.src-card .ep-menu:not([hidden])')) { e.stopPropagation(); closeMenus(); }
}, true);
