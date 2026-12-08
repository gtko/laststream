/* « Créer ma collection » (page Personnaliser l'accueil) : par une règle (type, genre, années, note, ordre) avec
 * l'aperçu en direct, à la main (recherche de titres), ou importée d'un autre service : lien d'une liste publique
 * MDBList, Trakt ou TMDB (remise à jour par le serveur), ou export CSV d'IMDb ou de Letterboxd. */
import { MAX_LIST_TITLES, type RowSource } from '../data/homeLayout';
import { genreChoices, importedKeys, parseCsvList, resolveCsv, ruleParams, type Rule } from '../data/homeRowSources';
import { tmdb } from '../data/lt';
import { IMG } from './constants.js';
import { esc } from './util.js';
import { t as tr } from '../i18n';

export interface CreatorDeps {
  save: (title: string, sub: string, src: RowSource) => Promise<void>;
  close: () => void;
}

type Mode = 'rule' | 'hand' | 'import';
interface Picked { key: string; name: string }

interface Draft {
  mode: Mode;
  name: string;
  rule: Rule;
  picked: Picked[];
  /** Import : lien vérifié, ou clés lues d'un fichier CSV. */
  url: string;
  csvKeys: string[];
  importInfo: string;
}

export const newDraft = (): Draft => ({
  mode: 'rule', name: '', picked: [], url: '', csvKeys: [], importInfo: '',
  rule: { type: 'movie', genre: null, from: null, to: null, rating: 0, sort: 'popularity' },
});

let draft: Draft = newDraft();
let previewToken = 0;

const opt = (v: string, label: string, cur: string): string => '<option value="' + esc(v) + '"' + (v === cur ? ' selected' : '') + '>' + esc(label) + '</option>';
const field = (id: string, label: string, control: string): string => '<div class="he-f"><label for="' + id + '">' + esc(label) + '</label>' + control + '</div>';
const tab = (m: Mode, label: string): string => '<button type="button" class="pill" data-hc-mode="' + m + '" aria-pressed="' + String(draft.mode === m) + '">' + esc(label) + '</button>';

function ruleHTML(): string {
  const r = draft.rule;
  const year = (id: string, v: number | null): string => '<input id="' + id + '" class="he-input" type="number" min="1900" max="2100" inputmode="numeric" data-hc-rule value="' + (v ?? '') + '">';
  return '<div class="he-grid">' +
    field('hc-type', tr('Type'), '<select id="hc-type" class="he-input" data-hc-rule>' + opt('movie', tr('Films'), r.type) + opt('tv', tr('Séries'), r.type) + '</select>') +
    field('hc-genre', tr('Genre'), '<select id="hc-genre" class="he-input" data-hc-rule>' + opt('', tr('Tous'), String(r.genre ?? '')) + genreChoices(r.type).map((g) => opt(String(g.id), g.label, String(r.genre ?? ''))).join('') + '</select>') +
    field('hc-from', tr('De (année)'), year('hc-from', r.from)) + field('hc-to', tr('À (année)'), year('hc-to', r.to)) +
    field('hc-rating', tr('Note minimale'), '<select id="hc-rating" class="he-input" data-hc-rule>' + ['0', '6', '7', '8'].map((v) => opt(v, v === '0' ? tr('Aucune') : v + ' / 10', String(r.rating))).join('') + '</select>') +
    field('hc-sort', tr('Ordre'), '<select id="hc-sort" class="he-input" data-hc-rule>' + opt('popularity', tr('Les plus populaires'), r.sort) + opt('rating', tr('Les mieux notés'), r.sort) + opt('recent', tr('Les plus récents'), r.sort) + '</select>') +
    '</div><p class="he-count" id="hc-count" role="status" aria-live="polite"></p><div class="he-preview" id="hc-preview" aria-hidden="true"></div>';
}

function handHTML(): string {
  return field('hc-q', tr('Ajouter un titre'), '<input id="hc-q" class="he-input" type="search" autocomplete="off" data-hc-search placeholder="' + tr('Cherche un film ou une série') + '">') +
    '<ul class="he-add-list" id="hc-results"></ul>' +
    '<p class="he-label">' + tr('Dans la collection ({n})', { n: draft.picked.length }) + '</p>' +
    '<div class="he-chips">' + draft.picked.map((p) => '<button type="button" class="he-chip" data-hc-unpick="' + esc(p.key) + '" aria-label="' + esc(tr('Retirer {title}', { title: p.name })) + '">' + esc(p.name) + ' ×</button>').join('') + '</div>';
}

function importHTML(): string {
  return '<form class="he-ai-row" data-hc-url>' + field('hc-url', tr('Lien d’une liste publique (MDBList, Trakt, TMDB)'), '<input id="hc-url" class="he-input" type="url" placeholder="https://mdblist.com/lists/…" value="' + esc(draft.url) + '">') +
    '<button type="submit" class="btn btn-ghost btn-sm">' + tr('Vérifier') + '</button></form>' +
    field('hc-csv', tr('Ou un export CSV d’IMDb ou de Letterboxd'), '<input id="hc-csv" class="he-input" type="file" accept=".csv,text/csv" data-hc-csv>') +
    '<p class="he-count" id="hc-import" role="status" aria-live="polite">' + esc(draft.importInfo) + '</p>' +
    '<p class="he-note">' + tr('Une liste importée par lien se remet à jour toute seule, comme la liste d’origine.') + '</p>';
}

function creatorHTML(): string {
  const body = draft.mode === 'rule' ? ruleHTML() : draft.mode === 'hand' ? handHTML() : importHTML();
  return '<div class="he-create-head"><button type="button" class="he-ib" data-hc-back aria-label="' + tr('Retour') + '">‹</button><h2 class="he-add-h" id="he-add-h">' + tr('Nouvelle collection') + '</h2></div>' +
    field('hc-name', tr('Nom'), '<input id="hc-name" class="he-input" type="text" maxlength="80" data-hc-name value="' + esc(draft.name) + '" placeholder="' + tr('Ma collection') + '">') +
    '<div class="pills" data-nav role="group" aria-label="' + tr('Façon de remplir') + '">' + tab('rule', tr('Règle')) + tab('hand', tr('À la main')) + tab('import', tr('Importer')) + '</div>' +
    '<div class="he-create-body">' + body + '</div>' +
    '<button type="button" class="btn btn-primary he-create" data-hc-save>' + tr('Créer et l’ajouter à l’accueil') + '</button>';
}

// ---------- Lecture du formulaire ----------

const numOrNull = (v: string | undefined): number | null => (v && /^\d{4}$/.test(v) ? Number(v) : null);

/** Règle lue depuis les champs. */
export function readRule(root: ParentNode): Rule {
  const v = (id: string): string => root.querySelector<HTMLInputElement | HTMLSelectElement>('#' + id)?.value ?? '';
  const type = v('hc-type') === 'tv' ? 'tv' : 'movie';
  const genre = type === draft.rule.type && v('hc-genre') ? Number(v('hc-genre')) : null;
  const sort = (['popularity', 'rating', 'recent'] as const).find((s) => s === v('hc-sort')) ?? 'popularity';
  return { type, genre, from: numOrNull(v('hc-from')), to: numOrNull(v('hc-to')), rating: Number(v('hc-rating')) || 0, sort };
}

/** Nom proposé d'après la règle quand l'utilisateur n'en a pas donné. */
export function ruleName(r: Rule): string {
  const g = genreChoices(r.type).find((x) => x.id === r.genre)?.label;
  const base = g ?? (r.type === 'tv' ? tr('Séries') : tr('Films'));
  const years = r.from && r.to ? ' ' + r.from + '-' + r.to : r.from ? ' ' + tr('depuis {y}', { y: r.from }) : r.to ? ' ' + tr('avant {y}', { y: r.to + 1 }) : '';
  return base + years;
}

async function preview(root: HTMLElement): Promise<void> {
  const token = ++previewToken;
  const r = draft.rule;
  const j = await tmdb('discover/' + r.type, { include_adult: 'false', ...ruleParams(r) }).catch(() => null);
  if (token !== previewToken) return;
  const count = root.querySelector('#hc-count');
  const box = root.querySelector('#hc-preview');
  const n = typeof j?.total_results === 'number' ? j.total_results : 0;
  if (count) count.textContent = tr('{n} titres correspondent', { n: n.toLocaleString() });
  const posters: string[] = (Array.isArray(j?.results) ? j.results : []).filter((x: { poster_path?: string }) => x.poster_path).slice(0, 8).map((x: { poster_path: string }) => '<img src="' + esc(IMG('w185', x.poster_path)) + '" alt="" loading="lazy">');
  // eslint-disable-next-line laststream/no-html-sink -- gabarit local, textes venus de l’API ou de l’utilisateur échappés par esc()
  if (box) box.innerHTML = posters.join('');
}

let searchTimer = 0;

async function search(root: HTMLElement, q: string): Promise<void> {
  const list = root.querySelector('#hc-results');
  if (!list) return;
  if (q.length < 2) { list.innerHTML = ''; return; }
  const j = await tmdb('search/multi', { query: q }).catch(() => null);
  const hits = (Array.isArray(j?.results) ? j.results : []).filter((x: { media_type?: string }) => x.media_type === 'movie' || x.media_type === 'tv').slice(0, 8);
  // eslint-disable-next-line laststream/no-html-sink -- gabarit local, textes venus de l’API ou de l’utilisateur échappés par esc()
  list.innerHTML = hits.map((x: { media_type: string; id: number; title?: string; name?: string; release_date?: string; first_air_date?: string }) => {
    const name = x.title ?? x.name ?? '';
    const year = (x.release_date ?? x.first_air_date ?? '').slice(0, 4);
    return '<li><button type="button" class="he-add-item" data-hc-pick="' + esc(x.media_type + ':' + x.id) + '" data-name="' + esc(name) + '"><span class="he-add-t">' + esc(name) + '</span><span class="he-add-s">' + esc(year) + '</span></button></li>';
  }).join('');
}

async function checkUrl(root: HTMLElement, url: string): Promise<void> {
  draft.url = url;
  draft.csvKeys = [];
  draft.importInfo = tr('Vérification…');
  paintInfo(root);
  try {
    const got = await importedKeys(url);
    draft.importInfo = got.keys.length ? tr('{n} titres trouvés', { n: got.keys.length }) : tr('Liste vide ou privée.');
    if (!draft.name && got.title) draft.name = got.title;
  } catch {
    draft.url = '';
    draft.importInfo = tr('Lien non reconnu. Colle l’adresse d’une liste publique MDBList, Trakt ou TMDB.');
  }
  paintInfo(root);
}

async function readCsv(root: HTMLElement, file: File): Promise<void> {
  const entries = parseCsvList(await file.text(), MAX_LIST_TITLES);
  if (!entries) { draft.importInfo = tr('Ce fichier n’est pas un export IMDb ou Letterboxd.'); paintInfo(root); return; }
  draft.importInfo = tr('Recherche des titres…');
  paintInfo(root);
  draft.csvKeys = await resolveCsv(entries);
  draft.url = '';
  draft.importInfo = tr('{n} titres reconnus sur {total}', { n: draft.csvKeys.length, total: entries.length });
  if (!draft.name) draft.name = file.name.replace(/\.csv$/i, '').slice(0, 80);
  paintInfo(root);
}

function paintInfo(root: HTMLElement): void {
  const el = root.querySelector('#hc-import');
  if (el) el.textContent = draft.importInfo;
  const name = root.querySelector<HTMLInputElement>('#hc-name');
  if (name && !name.value && draft.name) name.value = draft.name;
}

/** Rangée à créer d'après le brouillon, ou un message d'erreur. */
export function sourceOf(d: Draft): { title: string; sub: string; src: RowSource } | string {
  if (d.mode === 'rule') return { title: d.name || ruleName(d.rule), sub: tr('Ta collection · règle'), src: { k: 'disc', t: d.rule.type, p: ruleParams(d.rule) } };
  if (d.mode === 'hand') return d.picked.length ? { title: d.name || tr('Ma collection'), sub: tr('Ta collection · {n} titres', { n: d.picked.length }), src: { k: 'list', keys: d.picked.map((p) => p.key) } } : tr('Ajoute au moins un titre.');
  if (d.url) return { title: d.name || tr('Liste importée'), sub: tr('Importée · mise à jour automatique'), src: { k: 'url', url: d.url } };
  return d.csvKeys.length ? { title: d.name || tr('Liste importée'), sub: tr('Importée d’un fichier'), src: { k: 'list', keys: d.csvKeys } } : tr('Vérifie un lien ou choisis un fichier.');
}

// ---------- Montage ----------

function paint(root: HTMLElement): void {
  // eslint-disable-next-line laststream/no-html-sink -- gabarit local, textes venus de l’API ou de l’utilisateur échappés par esc()
  root.innerHTML = creatorHTML();
  if (draft.mode === 'rule') void preview(root);
}

function onClick(e: Event, root: HTMLElement, deps: CreatorDeps): void {
  const b = e.target instanceof Element ? e.target.closest<HTMLElement>('button') : null;
  const d = b?.dataset;
  if (!b || !d) return;
  if (d.hcMode) { draft.mode = d.hcMode as Mode; paint(root); root.querySelector<HTMLElement>('[data-hc-mode="' + draft.mode + '"]')?.focus(); }
  else if (b.hasAttribute('data-hc-back')) deps.close();
  else if (d.hcPick && !draft.picked.some((p) => p.key === d.hcPick) && draft.picked.length < MAX_LIST_TITLES) { draft.picked.push({ key: d.hcPick, name: d.name ?? '' }); repaintHand(root); }
  else if (d.hcUnpick) { draft.picked = draft.picked.filter((p) => p.key !== d.hcUnpick); repaintHand(root); }
  else if (b.hasAttribute('data-hc-save')) void save(root, deps);
}

function repaintHand(root: HTMLElement): void {
  const q = root.querySelector<HTMLInputElement>('#hc-q')?.value ?? '';
  const results = root.querySelector('#hc-results')?.innerHTML ?? '';
  paint(root);
  const input = root.querySelector<HTMLInputElement>('#hc-q');
  if (input) { input.value = q; input.focus(); }
  const list = root.querySelector('#hc-results');
  // eslint-disable-next-line laststream/no-html-sink -- gabarit local, textes venus de l’API ou de l’utilisateur échappés par esc()
  if (list) list.innerHTML = results;
}

async function save(root: HTMLElement, deps: CreatorDeps): Promise<void> {
  draft.name = (root.querySelector<HTMLInputElement>('#hc-name')?.value ?? '').trim();
  const out = sourceOf(draft);
  if (typeof out === 'string') {
    const info = root.querySelector('#hc-import') ?? root.querySelector('#hc-count');
    if (info) info.textContent = out;
    return;
  }
  await deps.save(out.title, out.sub, out.src);
  draft = newDraft();
  deps.close();
}

function onInput(e: Event, root: HTMLElement): void {
  const el = e.target instanceof HTMLElement ? e.target : null;
  if (!el) return;
  if (el.matches('[data-hc-name]')) draft.name = (el as HTMLInputElement).value;
  else if (el.matches('[data-hc-rule]')) {
    const typeChanged = el.id === 'hc-type';
    draft.rule = readRule(root);
    if (typeChanged) paint(root);
    else void preview(root);
  } else if (el.matches('[data-hc-search]')) {
    clearTimeout(searchTimer);
    searchTimer = window.setTimeout(() => { void search(root, (el as HTMLInputElement).value.trim()); }, 250);
  } else if (el.matches('[data-hc-csv]')) {
    const f = (el as HTMLInputElement).files?.[0];
    if (f) void readCsv(root, f);
  }
}

/** Remplace le contenu de `root` (le panneau d'ajout) par le créateur de collection. */
export function openCreator(root: HTMLElement, deps: CreatorDeps): void {
  const ac = new AbortController();
  const holder = root as HTMLElement & { _heAbort?: AbortController };
  holder._heAbort?.abort();
  holder._heAbort = ac;
  const { signal } = ac;
  root.addEventListener('click', (e) => onClick(e, root, deps), { signal });
  root.addEventListener('change', (e) => onInput(e, root), { signal });
  root.addEventListener('input', (e) => { if (e.target instanceof HTMLElement && !e.target.matches('[data-hc-rule],[data-hc-csv]')) onInput(e, root); }, { signal });
  root.addEventListener('submit', (e) => {
    e.preventDefault();
    const url = root.querySelector<HTMLInputElement>('#hc-url')?.value.trim() ?? '';
    if (url) void checkUrl(root, url);
  }, { signal });
  paint(root);
  root.querySelector<HTMLElement>('#hc-name')?.focus();
}
