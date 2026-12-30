/* Accueil « long » : rangées définies dans src/data/rows.ts, chargées à la demande (2 rangées d'avance),
 * sans doublon excessif, avec « Tout voir » paginé (#/browse/:rowId). */
import { infiniteList } from './infinite';
import { applyRestore } from './router';
import { closeHover } from './hover';
import { filterAvailable } from './avail';
import { filterDocsAvailable } from '../data/docsAvail';
import { isReleasedItem, releasedParams, todayStr } from './dates';
import { isKidProfile, kidMaxAge, kidSection } from '../data/auth';
import { libres, tmdb, top10 } from '../data/lt';
import { getRegion } from '../data/prefs';
import { keepVisible } from '../data/homeFilters';
import { activeRows, Appearances, fillRow, passesQuality, pickSeed, rankTop, kidBase, makeCtx, DOCS_ROW_MAX, MIN_ITEMS, PROBES, ROW_MAX, rowById, TOP_COUNT } from '../data/rows';
import { userStore } from '../data/userStore';
import { listOf, register } from './catalog';
import { detailEl } from './dom';
import { teardownFiche } from './fiche';
import { row, section, topBar } from './fragments';
import { ghostRegistry, settleRegistry } from './homeGhost';
import { pickRow, type Spot } from './registryOrder';
import { loadServices } from './services';
import { state } from './state';
import { observeTiles, posterCard, tileCard, topCard } from './tiles';
import { esc } from './util';
import { addonCardHTML } from './addonCatalogPage';
import { addonHomeRows, resolveAddonRow } from './addonRows';
import { t as tr } from '../i18n';
import type { Json } from '../data/lt';
import type { RowCtx } from '../data/rows';

/** Définition de rangée : celles de data/rows.ts et celles des catalogues d'addon (fetch.k « addon »). */
type Def = Json;
/** Titre du catalogue (forme de catalog.ts, enregistré dans state.byKey). */
type Item = Json;
type Source = { key: string; type: string; id: string | number; title: string };
type RowRes = { title: string; raw?: number; items: Item[] };

const AHEAD_PX = 1400;
const aheadPx = () => Math.max(AHEAD_PX, window.innerHeight * 2);
const WARM = 3;
const AT_ONCE = 4;
const AT_ONCE_SEEN = 8;
const SCROLL_REST_MS = 80;
const SCROLL_MAX_WAIT_MS = 240;

// ---------- Paramètres pris en charge par le serveur ----------
const probes = new Map<string, Promise<boolean>>();

/** Vérifie une fois (avec une valeur impossible) que lastAddon applique bien le paramètre ; sinon la rangée est masquée. */
export function supports(param: string): Promise<boolean> {
  const spec = PROBES[param];
  if (!spec) return Promise.resolve(true); // paramètre historique de la liste blanche
  if (!probes.has(param)) {
    probes.set(param, tmdb('discover/' + spec.type, { include_adult: 'false', ...spec.params })
      .then((j) => (spec.mode === 'lowTop' ? !j.results.length || (j.results[0].vote_count || 0) <= 5 : !(j.results && j.results.length)))
      .catch(() => false));
  }
  return probes.get(param)!;
}

async function rowAvailable(def: { needs?: string[] }) {
  if (!def.needs || !def.needs.length) return true;
  return (await Promise.all(def.needs.map(supports))).every(Boolean);
}

// ---------- Sources personnalisées ----------
// Une graine ne pilote qu'une seule rangée personnalisée (« Parce que tu as regardé / aimé X »).
const seeds = new Map<string, Source>(); // identifiant de rangée -> graine
const usedSeeds = new Set<string>();

function seedFor(def: Def, candidates: Source[]) {
  if (seeds.has(def.id)) return seeds.get(def.id);
  const pick = pickSeed(candidates, usedSeeds);
  if (!pick) return null;
  seeds.set(def.id, pick);
  usedSeeds.add(pick.key);
  return pick;
}

function watchedSources() {
  const seen = new Set<string>();
  const out: Source[] = [];
  const add = (e: Json) => { if (e.key && e.title && !seen.has(e.key)) { seen.add(e.key); out.push({ key: e.key, type: e.type, id: e.id, title: e.title }); } };
  userStore.continueWatching().forEach(add);
  userStore.getLibrary().sort((a, b) => b.addedAt - a.addedAt).forEach((e) => add({ key: e.type + ':' + e.id, type: e.type, id: e.id, title: e.title }));
  return out;
}

function ratedSources() {
  const list = (userStore.getRatings ? userStore.getRatings() : []).filter((r) => r.rating >= 4 && r.title);
  return list.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0)).map((r) => ({ key: r.type + ':' + r.id, type: r.type, id: r.id, title: r.title }));
}

const followedPeople = () => (userStore.getFollows ? userStore.getFollows('person').map((p) => ({ id: p.id, name: p.title })) : []);

// ---------- Récupération ----------
// Seuls les titres déjà sortis (hors rangées « Bientôt » : def.upcoming).
const toItems = (json: Json, forced?: string, upcoming?: boolean): Item[] => {
  const l = listOf(json, forced);
  return l ? l.filter((it: Item) => (it.poster || it.backdropPath) && (upcoming || (isReleasedItem(it) && passesQuality(it)))).map(register) : [];
};
// Top 10 : la disponibilité et la sortie sont décidées par le serveur (lt/top10.ts) ; restent le visuel et la qualité.
const toTopItems = (json: Json, forced?: string): Item[] => {
  const l = listOf(json, forced);
  return l ? l.filter((it: Item) => (it.poster || it.backdropPath) && passesQuality(it)).map(register) : [];
};

function interleave(a: Item[], b: Item[]) {
  const out: Item[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    [a[i], b[i]].forEach((it) => { if (it && !seen.has(it.key)) { seen.add(it.key); out.push(it); } });
  }
  return out;
}

const tvParams = (p: Record<string, unknown>) => {
  const out: Record<string, string> = {};
  Object.entries(p).forEach(([k, v]) => {
    out[k.replace('primary_release_date', 'first_air_date')] = String(v).replace('primary_release_date', 'first_air_date');
  });
  return out;
};

/** Titre et titres d'une rangée (page 1 par défaut). Null si la rangée n'a pas de source (rien regardé, rien noté…). */
export async function resolveRow(def: Def, page = 1, ctx: RowCtx = makeCtx(getRegion().code, kidMaxAge())): Promise<RowRes | null> {
  const f = def.fetch;
  const pg = page > 1 ? { page } : {};
  if (f.k === 'discover') return { title: def.title, items: toItems(await tmdb('discover/' + f.type, { ...releasedParams(f.type), ...f.params(ctx), ...pg }), f.type) };
  if (f.k === 'top10') {
    // Top 10 : une page des tendances de la semaine, filtrée côté serveur (titres disponibles dans la région). `raw` = titres
    // reçus de la source avant filtre (0 : fin de la source), pour que la rangée complète sa page suivante.
    const json = await top10(f.type, page);
    return { title: def.title, raw: typeof json?.raw === 'number' ? json.raw : 0, items: toTopItems(json, f.type) };
  }
  if (f.k === 'list') return { title: def.title, items: toItems(await tmdb(f.path, pg), f.type, def.upcoming) };
  if (f.k === 'collections') {
    if (page > 1) return { title: def.title, items: [] };
    const res = await Promise.allSettled(f.ids.map((id: number) => tmdb('collection/' + id)));
    const items: Item[] = [];
    res.forEach((r) => {
      if (r.status !== 'fulfilled') return;
      const parts = (r.value.parts || []).filter((p: Json) => p.poster_path).sort((a: Json, b: Json) => String(a.release_date || '9999').localeCompare(String(b.release_date || '9999')));
      const first = parts.find((p: Json) => p.release_date && p.release_date <= todayStr()); // la première partie déjà sortie
      if (first) items.push(register(listOf({ results: [first] }, 'movie')[0]));
    });
    return { title: def.title, items };
  }
  if (f.k === 'libres') {
    // Classiques libres : identifiants servis par lastAddon, fiches lues chez TMDB (une par film, en cache). `raw` = films
    // reçus (0 : fin de la liste), pour que la rangée s'arrête au lieu de demander des pages vides.
    const json = await libres(page);
    const ids = (Array.isArray(json?.results) ? json.results : []).map((r: Json) => r && r.tmdb).filter((id: unknown) => Number.isInteger(id));
    const res = await Promise.allSettled(ids.map((id: number) => tmdb('movie/' + id)));
    const items: Item[] = [];
    res.forEach((r) => {
      if (r.status !== 'fulfilled' || !r.value || !r.value.poster_path) return;
      const item = listOf({ results: [r.value] }, 'movie')[0];
      if (item) items.push(register(item));
    });
    return { title: def.title, raw: ids.length, items };
  }
  if (f.k === 'provider') {
    let services;
    try { services = await loadServices(); } catch (_) { return null; }
    const sv = services.find((s: Json) => s.slug === f.slug);
    if (!sv) return null;
    const one = async (type: 'movie' | 'tv') => {
      const base = def.kid ? kidBase(ctx, type) : { sort_by: 'popularity.desc', include_adult: 'false' };
      const extra = f.params ? f.params(ctx) : {};
      const params = { ...base, ...releasedParams(type), ...(type === 'tv' ? tvParams(extra) : extra), watch_region: ctx.region, with_watch_providers: sv.ids.join('|'), with_watch_monetization_types: 'flatrate|free|ads', ...pg };
      return toItems(await tmdb('discover/' + type, params), type);
    };
    if (f.type === 'both') {
      const [m, t] = await Promise.allSettled([one('movie'), one('tv')]);
      return { title: def.title, items: interleave(m.status === 'fulfilled' ? m.value : [], t.status === 'fulfilled' ? t.value : []) };
    }
    return { title: def.title, items: await one(f.type) };
  }
  if (f.k === 'because') {
    const src = seedFor(def, f.source === 'watched' ? watchedSources() : ratedSources());
    if (!src) return null;
    let items: Item[];
    if (f.source === 'watched') {
      // Recommandations de TMDB pour ce que tu as regardé.
      items = toItems(await tmdb(src.type + '/' + src.id + '/recommendations', pg), src.type);
    } else {
      // Titres aimés : « similaires » mêlés à une découverte par genres, pour ne pas répéter la rangée précédente.
      const detail = await tmdb(src.type + '/' + src.id).catch(() => null);
      const genres = ((detail && detail.genres) || []).slice(0, 2).map((g: Json) => g.id).join(',');
      const [sim, disc] = await Promise.allSettled([
        tmdb(src.type + '/' + src.id + '/similar', pg),
        genres ? tmdb('discover/' + src.type, { ...releasedParams(src.type), with_genres: genres, sort_by: 'vote_average.desc', 'vote_count.gte': src.type === 'tv' ? '300' : '1000', ...pg }) : Promise.reject(new Error('genres')),
      ]);
      items = interleave(sim.status === 'fulfilled' ? toItems(sim.value, src.type) : [], disc.status === 'fulfilled' ? toItems(disc.value, src.type) : []);
    }
    items = items.filter((it: Item) => it.key !== src.key);
    return { title: (f.source === 'watched' ? tr('Parce que tu as regardé') + ' ' : tr('Parce que tu as aimé') + ' ') + src.title, items };
  }
  if (f.k === 'person') {
    const p = followedPeople()[f.index];
    if (!p) return null;
    if (page > 1) return { title: tr('Avec') + ' ' + (p.name || ''), items: [] };
    const j = await tmdb('person/' + p.id + '/combined_credits');
    const items = (j.cast || []).filter((c: Json) => c.poster_path && (c.media_type === 'movie' || c.media_type === 'tv') && !(c.genre_ids || []).some((g: number) => g === 10767 || g === 10763))
      .filter((c: Json) => (c.release_date || c.first_air_date || '9999') <= todayStr()).sort((a: Json, b: Json) => (b.popularity || 0) - (a.popularity || 0)).slice(0, 40).map((c: Json) => register(listOf({ results: [c] }, c.media_type)[0]));
    return { title: tr('Avec') + ' ' + (p.name || tr('ta personnalité suivie')), items };
  }
  if (f.k === 'addon') return resolveAddonRow(def, page);
  return null;
}

/**
 * Rangée telle qu'affichée sur l'accueil et dans « Tout voir » : titres déjà vus, masqués ou aux genres bannis retirés
 * (keepVisible). `raw` compte les titres de la page avant ce retrait : 0 signale la fin de la source.
 */
export async function resolveHomeRow(def: Def, page = 1, ctx?: RowCtx) {
  const res = await resolveRow(def, page, ctx);
  if (!res) return null;
  return { title: res.title, raw: res.raw ?? res.items.length, items: keepVisible(res.items) };
}

// ---------- Accueil : chargement progressif ----------
const reg = {
  token: 0,
  queue: [] as Def[],
  warm: new Map<string, ReturnType<typeof resolveHomeRow>>(),
  order: [] as Def[],
  placed: new Map<string, HTMLElement>(),
  keys: new Map<string, Set<string>>(),
  running: 0,
  slow: 0,
  held: false,
  loaded: 0,
  lastRow: null as Element | null,
  appear: new Appearances(),
  sentinel: null as Element | null,
  io: null as IntersectionObserver | null,
  ctx: undefined as RowCtx | undefined,
  onDone: null as (() => void) | null,
  done: false,
  onScroll: null as (() => void) | null,
  scrollTimer: 0,
  scrollSince: 0,
};

export function stopRegistry() {
  reg.token++;
  if (reg.io) reg.io.disconnect();
  reg.io = null;
  if (reg.onScroll) window.removeEventListener('scroll', reg.onScroll);
  reg.onScroll = null;
  clearTimeout(reg.scrollTimer);
  reg.scrollSince = 0;
  reg.queue = [];
  reg.warm.clear();
  reg.sentinel = null;
}

const ghostOf = (id: string) => reg.sentinel?.parentNode?.querySelector('.hg[data-hg="' + CSS.escape(id) + '"]') ?? null;

function anchorAfter(def: Def): Element | null {
  for (const d of reg.order.slice(reg.order.indexOf(def) + 1)) {
    const el = reg.placed.get(d.id) ?? ghostOf(d.id);
    if (el) return el;
  }
  return reg.sentinel;
}

function neighbourKeys(def: Def): Set<string> {
  const at = reg.order.indexOf(def);
  const keysOf = (defs: Def[]) => reg.keys.get(defs.find((d) => reg.keys.has(d.id))?.id) ?? [];
  return new Set([...keysOf(reg.order.slice(0, at).reverse()), ...keysOf(reg.order.slice(at + 1))]);
}

function spots(): Spot[] {
  let below = reg.sentinel!.getBoundingClientRect().top;
  const out: Spot[] = [];
  const waiting = new Set(reg.queue);
  for (const def of [...reg.order].reverse()) {
    const own = reg.placed.get(def.id) ?? ghostOf(def.id);
    const box = own?.getBoundingClientRect();
    if (waiting.has(def)) out.unshift(box ? { top: box.top, bottom: box.bottom } : { top: below, bottom: below });
    if (box) below = box.top;
  }
  return out;
}

function nextRow(): Def | null {
  if (!reg.sentinel || !reg.queue.length) return null;
  if (reg.lastRow && reg.lastRow.getBoundingClientRect().height === 0 && reg.loaded + reg.running >= 6) return null;
  const pick = pickRow(spots(), window.innerHeight, aheadPx());
  if (!pick) return null;
  if (!reg.held) return reg.running ? null : reg.queue.shift();
  const limit = pick.seen ? AT_ONCE_SEEN : AT_ONCE;
  return reg.running - reg.slow < limit ? reg.queue.splice(pick.index, 1)[0] : null;
}

function renderDef(def: Def, title: string, items: Item[]) {
  const addon = def.fetch.k === 'addon';
  const link = def.noBrowse ? '' : addon
    ? ' <a class="row-link" href="' + esc(def.browseHref) + '" data-go>' + tr('Tout voir') + '</a>'
    : ' <a class="row-link" href="#/browse/' + esc(def.id) + '" data-browse="' + esc(def.id) + '">' + tr('Tout voir') + '</a>';
  let html;
  if (def.kind === 'top10') html = row(rankTop(items).map(({ item, rank }) => topCard(item, rank)).join(''));
  else if (addon) html = row(items.map((it: Item, i: number) => addonCardHTML(it, i)).join(''));
  else if (def.kind === 'landscape') html = row(items.map((it: Item) => tileCard(it, { variant: 'land' })).join(''));
  else if (def.kind === 'logoCard') html = row(items.map((it: Item) => tileCard(it, { variant: 'logo' })).join(''));
  else html = row(items.map((it: Item) => posterCard(it)).join(''));
  return section(def.id, title, items, () => html).replace('</h2>', link + '</h2>');
}

/** Titres d'une rangée à afficher : Top 10 complet, documentaires limités (chacun est vérifié auprès des extensions). */
const rowWant = (def: { kind: string; docs?: boolean }): number => (def.kind === 'top10' ? TOP_COUNT : def.docs ? DOCS_ROW_MAX : ROW_MAX);

/**
 * Titres jouables d'un lot : contrôle TMDB (films récents), puis, pour les documentaires, seulement ceux qu'une extension
 * propose (au plus `need`).
 */
async function playable(def: { docs?: boolean; cinema?: boolean }, items: Item[], need: number): Promise<Item[]> {
  const ok = await filterAvailable(items, { cinema: def.cinema });
  return def.docs ? filterDocsAvailable(ok, need, undefined, { onAbsent: dropDocTile }) : ok;
}

/** Documentaire affiché avant la fin de sa vérification puis trouvé absent : sa tuile quitte les rangées de documentaires. */
function dropDocTile(key: string) {
  document.querySelectorAll('[data-docs] [data-tile="' + CSS.escape(key) + '"]').forEach((tile) => tile.remove());
}

/** Marque une rangée (ou une grille) de documentaires : ses tuiles peuvent être retirées après coup (dropDocTile). */
const markDocs = (def: { docs?: boolean }, el: Element | null) => { if (def.docs && el) el.setAttribute('data-docs', ''); };

function firstPage(def: Def) {
  let p = reg.warm.get(def.id);
  if (!p) {
    const ctx = reg.ctx;
    p = def.needs?.length ? rowAvailable(def).then((ok) => (ok ? resolveHomeRow(def, 1, ctx) : null)) : resolveHomeRow(def, 1, ctx);
    p.then((res) => (res && def.fetch.k !== 'top10' && def.fetch.k !== 'addon' ? filterAvailable(res.items, { cinema: def.cinema }) : null)).catch(() => undefined);
    reg.warm.set(def.id, p);
  }
  return p;
}

async function loadRow(def: Def) {
  const token = reg.token;
  const first = firstPage(def);
  if (!reg.held) reg.queue.slice(0, WARM).filter((d) => d.fetch.k !== 'addon').forEach(firstPage);
  try {
    const el = await buildRow(def, first, token);
    if (token !== reg.token || !reg.sentinel) return;
    const slot = reg.sentinel.parentNode!;
    const before = ghostOf(def.id) ?? anchorAfter(def);
    if (el) {
      slot.insertBefore(el, before);
      reg.placed.set(def.id, el);
    }
    settleRegistry(slot, def.id, el);
    if (!el) return;
    observeTiles(el);
    reg.loaded += 1;
    reg.lastRow = el;
    closeHover();
  } catch (_) {
    if (token === reg.token) ghostOf(def.id)?.remove();
  }
}

async function buildRow(def: Def, first: ReturnType<typeof resolveHomeRow>, token: number): Promise<HTMLElement | null> {
  if (!(await rowAvailable(def))) return null;
  // Les titres retirés par le filtre (déjà vus, masqués, genres bannis) sont remplacés par ceux des pages suivantes.
  const res = await fillRow<Item>(
    async (page) => (token !== reg.token ? null : page === 1 ? first : resolveHomeRow(def, page, reg.ctx)),
    rowWant(def),
    async (fresh, need) => {
      const near = neighbourKeys(def);
      const open = fresh.filter((it) => reg.appear.canShow(it.key) && !near.has(it.key));
      // Top 10 et catalogues d'addon : pas de contrôle de disponibilité TMDB (déjà filtré côté serveur, ou identifiants propres à l'addon).
      return def.fetch.k === 'top10' || def.fetch.k === 'addon' ? open : playable(def, open, need);
    },
  );
  if (token !== reg.token || !res) return null;
  const min = def.minItems || MIN_ITEMS;
  if (res.items.length < min) return null;
  const near = neighbourKeys(def);
  const items = res.items.filter((it: Item) => reg.appear.canShow(it.key) && !near.has(it.key));
  if (items.length < min) return buildRow(def, first, token);
  items.forEach((it: Item) => reg.appear.commit(it.key));
  reg.keys.set(def.id, new Set(items.map((it: Item) => it.key)));
  const holder = document.createElement('div');
  holder.innerHTML = renderDef(def, res.title, items); // eslint-disable-line laststream/no-html-sink -- gabarits locaux, titres passés par esc()
  const el = holder.firstElementChild as HTMLElement;
  markDocs(def, el);
  return el;
}

function pump() {
  const token = reg.token;
  for (let def = nextRow(); def; def = nextRow()) {
    reg.running += 1;
    const slow = def.docs ? 1 : 0;
    reg.slow += slow;
    void loadRow(def).finally(() => {
      if (token !== reg.token) return;
      reg.running -= 1;
      reg.slow -= slow;
      pump();
    });
  }
  if (reg.queue.length || reg.running || reg.done || !reg.sentinel) return;
  reg.done = true;
  reg.sentinel.remove();
  if (reg.onDone) reg.onDone();
}

function pumpAtRest() {
  const now = Date.now();
  reg.scrollSince ||= now;
  clearTimeout(reg.scrollTimer);
  reg.scrollTimer = window.setTimeout(() => { reg.scrollSince = 0; pump(); }, Math.max(0, Math.min(SCROLL_REST_MS, reg.scrollSince + SCROLL_MAX_WAIT_MS - now)));
}

function registryDefs(ctx: RowCtx): Def[] {
  const kid = isKidProfile();
  // Catalogues d'addon activés pour l'accueil : après les rangées existantes ; jamais sur un profil enfant.
  return [...activeRows(ctx, kid, kidSection), ...(kid ? [] : addonHomeRows())];
}

export const registryGhosts = (): string => ghostRegistry(registryDefs(makeCtx(getRegion().code, kidMaxAge())) as { id: string; title: string }[]);

/** Démarre le chargement des rangées dans #reg-slot. `onDone` est appelé quand toutes ont été traitées (Services, Ma bibliothèque). */
export function startRegistry(opts: { onDone?: () => void; seen?: string[] } = {}) {
  stopRegistry();
  const slot = document.getElementById('reg-slot');
  if (!slot) { if (opts.onDone) opts.onDone(); return; }
  reg.ctx = makeCtx(getRegion().code, kidMaxAge());
  reg.queue = registryDefs(reg.ctx);
  reg.order = [...reg.queue];
  reg.placed.clear();
  reg.keys.clear();
  reg.running = 0;
  reg.slow = 0;
  reg.held = document.documentElement.dataset.device !== 'tv';
  reg.loaded = 0;
  reg.lastRow = null;
  seeds.clear();
  usedSeeds.clear();
  reg.appear = new Appearances();
  reg.done = false;
  reg.onDone = opts.onDone || null;
  (opts.seen || []).forEach((k: string) => reg.appear.commit(k));
  state.top10.forEach((_, k) => reg.appear.commit(k));
  slot.innerHTML = (reg.held ? ghostRegistry(reg.queue as { id: string; title: string }[]) : '') + '<div class="reg-sentinel" aria-hidden="true"></div>'; // eslint-disable-line laststream/no-html-sink -- places tenues, textes échappés par esc()
  reg.sentinel = slot.lastElementChild;
  if ('IntersectionObserver' in window) {
    reg.io = new IntersectionObserver(() => { pump(); }, { rootMargin: '0px 0px ' + aheadPx() + 'px 0px' });
    Array.from(slot.children).forEach((el) => reg.io?.observe(el));
  }
  reg.onScroll = pumpAtRest;
  window.addEventListener('scroll', reg.onScroll, { passive: true });
  pump();
}

/** Rangées d'une page du menu préparées en même temps (requêtes et vérifications), affichées ensuite dans l'ordre. */
const HUB_PARALLEL = 4;

/**
 * Pages du menu principal (Films, Séries, Documentaires) : prépare les rangées `ids` en parallèle (HUB_PARALLEL à la fois) et les
 * affiche dans l'ordre dans `slot`, chacune dès qu'elle et celles d'avant sont prêtes, sans toucher au chargement progressif de
 * l'accueil. S'arrête dès que `alive()` est faux (page quittée). Renvoie le nombre de rangées affichées.
 */
export async function loadHubRows(ids: string[], slot: HTMLElement, alive: () => boolean): Promise<number> {
  const ctx = makeCtx(getRegion().code, kidMaxAge());
  const defs = ids.map((id) => rowById(id)).filter((def) => def && (!def.when || def.when(ctx)));
  const prepare = async (def: Def) => {
    if (!(await rowAvailable(def))) return null;
    return fillRow<Item>(
      async (page) => (alive() ? resolveHomeRow(def, page, ctx) : null),
      rowWant(def),
      async (fresh, need) => (def.fetch.k === 'top10' ? fresh : playable(def, fresh, need)),
    );
  };
  // File bornée : la rangée i ne démarre que quand une place se libère, dans l'ordre de la page.
  const jobs: Promise<{ title: string; items: Item[] } | null>[] = [];
  let next = 0;
  const launch = () => {
    if (next >= defs.length || !alive()) return;
    const def = defs[next++];
    const job = prepare(def).catch(() => null);
    jobs.push(job);
    job.finally(launch);
  };
  for (let i = 0; i < HUB_PARALLEL; i += 1) launch();
  const appear = new Appearances();
  let prev = new Set<string>();
  let shown = 0;
  for (let i = 0; i < defs.length; i += 1) {
    while (!jobs[i]) {
      if (!alive()) return shown;
      await new Promise((r) => setTimeout(r, 50));
    }
    const res = await jobs[i];
    if (!alive()) return shown;
    const def = defs[i];
    if (!def || !res) continue;
    // Un titre n'apparaît pas deux fois de suite ni plus de deux fois sur la page.
    const items = res.items.filter((it: Item) => appear.canShow(it.key) && !prev.has(it.key));
    if (items.length < (def.minItems || MIN_ITEMS)) continue;
    items.forEach((it: Item) => appear.commit(it.key));
    prev = new Set(items.map((it: Item) => it.key));
    const holder = document.createElement('div');
    holder.innerHTML = renderDef(def, res.title, items); // eslint-disable-line laststream/no-html-sink -- gabarits locaux, titres passés par esc()
    const el = holder.firstElementChild as HTMLElement;
    markDocs(def, el);
    slot.append(el);
    observeTiles(el);
    shown += 1;
  }
  return shown;
}

// ---------- « Tout voir » ----------

export const browseAllowed = (id: string) => {
  const def = rowById(id);
  if (!def) return false;
  return isKidProfile() ? !!def.kid && (!def.section || kidSection(def.section)) : !def.kid;
};

export async function showBrowse(id: string) {
  teardownFiche();
  state.kind = 'browse';
  const def = browseAllowed(id) ? rowById(id) : null;
  const title = def ? def.title || tr('Catalogue') : tr('Catalogue');
  document.title = tr('{title} · Laststream', { title });
  detailEl.innerHTML = topBar(false) + // eslint-disable-line laststream/no-html-sink -- gabarits locaux, titres passés par esc()
    '<article class="svc-page" aria-labelledby="svc-title"><header class="svc-head svc-head-plain"><div class="svc-head-t">' +
    '<h1 class="svc-title" id="svc-title" tabindex="-1">' + esc(title) + '</h1></div></header>' +
    '<div class="lib-grid" id="browse-grid" data-nav></div></article>';
  const h1 = detailEl.querySelector<HTMLElement>('#svc-title');
  if (h1) h1.focus({ preventScroll: true });
  const box = detailEl.querySelector('#browse-grid') as HTMLElement;
  if (def) markDocs(def, box);
  if (!def) { box.innerHTML = '<p class="row-msg">' + tr('Cette section n’est pas disponible.') + '</p>'; return; }
  const ctx = makeCtx(getRegion().code, kidMaxAge());
  const token = state.token;
  const card = (it: Item) => (def.kind === 'landscape' ? tileCard(it, { variant: 'land' }) : posterCard(it));
  const list = infiniteList({
    host: box,
    key: location.hash,
    restore: state.restoreY != null,
    load: async (page: number) => {
      // Une page entièrement filtrée (déjà vue, indisponible) ne doit pas arrêter la liste : on enchaîne jusqu'à 4 pages.
      const have = new Set(Array.from(box.querySelectorAll<HTMLElement>('[data-tile]')).map((e) => e.dataset.tile));
      for (let p = page, tries = 0; tries < 4; p += 1, tries += 1) {
        const res = await resolveHomeRow(def, p, ctx);
        if (token !== state.token) return { html: '', done: true };
        if (!res || res.raw === 0) return { html: '', done: true, };
        if (page === 1 && tries === 0 && h1) h1.textContent = res.title;
        const fresh = res.items.filter((it: Item) => !have.has(it.key));
        const items = def.fetch.k === 'top10' ? fresh : (await playable(def, fresh, ROW_MAX));
        if (items.length) return { html: items.map(card).join(''), done: false, advance: p - page + 1 };
      }
      return { html: '', done: true };
    },
    after: (host: HTMLElement) => observeTiles(host),
  });
  await list.ready;
  if (!box.children.length) box.innerHTML = '<p class="row-msg">' + tr('Rien à voir ici pour le moment.') + '</p>';
  applyRestore();
}
