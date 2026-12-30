import { filterAvailable } from './avail';
import { isReleasedItem } from './dates';
import { continueCardHTML, continueSig, hydrateContinue, isSeriesEnded } from './continue';
import { starsText } from './rate';
import { RECS_COUNT, HOME_ROW_COUNT, compactItems, excludeList, rawOf, readRecs, saveRecs, todayLocal } from '../data/recs';
import { HERO_MAX, heroCarousel, initHero, stopHero } from './hero';
import { kidHeroLabel, loadKidsHome, viewKids } from './kids';
import { registryGhosts, startRegistry, stopRegistry } from './registry';
import { ghostBlock, openMemory, settleBlock, watchGhosts } from './homeGhost';
import { canAdmin, isKidProfile, isServerMode, refreshRemote } from '../data/auth';
import { isConfigured, subscribe } from '../data/config';
import { onDataEvent } from '../data/events';
import { RESUME_EVENT, videoResumeList } from '../data/videoResume';
import { recommend, tmdb, top10 } from '../data/lt';
import { userStore } from '../data/userStore';
import { keepVisible, onHomeChange } from '../data/homeFilters';
import { isPlayerOpen } from '../player/sessionLoader';
import { fillRow, ROW_PAGES_MAX, TOP_COUNT } from '../data/rows';
import { getDetail, listOf, register, toItem } from './catalog';
import { rankItems } from './recoRank';
import { TABS } from './constants';
import { downloadsTabBadgeHTML } from './downloadBtn';
import { app } from './dom';
import { brand, row, section } from './fragments';
import { ICON } from './icons';
import { motionHooks } from './motionHooks';
import { renderLater, renderLibrary } from './library';
import { keepRowState } from './rows';
import { cancelDwell, setupPreviews, stopPreview } from './preview';
import { creditsLinkHTML } from './credits';
import { renderServices } from './services';
import { mainNavHTML, syncTopbar, topActionsHTML } from './topnav';
import { socialAvailable } from './socialButton';
import { mountRail, railSlotHTML, stripSlotHTML } from './friendRailSlot';
import { watchHeroSocial } from './heroSocial';
import { homeSocialMobileSlotHTML, homeSocialNowSlotHTML, homeSocialSlotHTML, mountHomeSocial } from './homeSocialSlot';
import { getState as socialState } from '../data/socialStore';
import { state } from './state';
import { observeTiles, posterCard, topCard } from './tiles';
import { renderTvRows } from './shows';
import { renderLive } from './tv';
import { cut, esc } from './util';
import { t } from '../i18n';
import { channelsOn, onFlags } from '../data/flags';
import { arrangeHome, initHomeVirtualizer } from './homeBlocks';
import type { HistoryEntry, Json } from '../data/lt';

type Item = Json;
type HomeData = Json;

const mountChan = () => void import('./channels/homeRows').then((m) => m.mountChannelRows(), () => {});
onFlags((f) => { if (!f.chaines) document.getElementById('chan-slot')?.replaceChildren(); else mountChan(); });

async function visibleMore(first: Item[], path: string, want: number, ok: (it: Item) => boolean = () => true) {
  const out = [...first];
  const have = new Set(out.map((it: Item) => it.key));
  for (let page = 2; page <= ROW_PAGES_MAX && out.length < want; page++) {
    const raw = ((listOf(await tmdb(path, { page }).catch(() => null)) || [])).filter((it: Item) => isReleasedItem(it) && ok(it) && !have.has(it.key));
    if (!raw.length) break;
    raw.forEach((it: Item) => have.add(it.key));
    keepVisible(await filterAvailable(raw) as Item[]).forEach((it: Item) => out.push(it));
  }
  return out.slice(0, want);
}

function visibleHome(d: HomeData) {
  if (d.kids) return { ...d, heroes: keepVisible(d.heroes || []) };
  const rowOf = (list: Item[] | null) => (list == null ? list : keepVisible(list));
  return { ...d, heroes: keepVisible(d.heroes), rows: { ...d.rows, start: rowOf(d.rows.start), top: rowOf(d.rows.top) } };
}

export async function loadHome(): Promise<HomeData> {
  const settled = await Promise.allSettled([
    top10('all', 1, 'day'),
    tmdb('trending/all/week'),
    tmdb('trending/movie/week'),
    tmdb('trending/tv/week'),
    top10('movie'),
    top10('tv'),
  ]);
  if (settled.every((r) => r.status === 'rejected')) throw new Error('catalogue injoignable');
  const val = (i: number): Json => (settled[i].status === 'fulfilled' ? settled[i].value : null);
  const dayRow = await fillRow<Item>(
    async (page) => {
      const json = page === 1 ? val(0) : await top10('all', page, 'day').catch(() => null);
      return json ? { title: '', raw: typeof json.raw === 'number' ? json.raw : 0, items: listOf(json) || [] } : null;
    },
    TOP_COUNT,
    async (fresh: Item[]) => keepVisible(fresh),
  );
  const day: Item[] = dayRow ? dayRow.items : [];
  const week: Item[] = keepVisible(await filterAvailable((listOf(val(1)) || []).filter(isReleasedItem)));
  if ([0, 1, 2, 3].every((i) => settled[i].status === 'rejected')) throw new Error(t('catalogue indisponible'));

  const films: Item[] = keepVisible((await filterAvailable((listOf(val(2), 'movie') || []).filter(isReleasedItem))).map((it: Item, i: number) => Object.assign(it, { heroRank: i + 1, heroKind: t('Film') })));
  const series: Item[] = keepVisible((listOf(val(3), 'tv') || []).filter(isReleasedItem).map((it: Item, i: number) => Object.assign(it, { heroRank: i + 1, heroKind: t('Série') })));
  const heroes: Item[] = [];
  const taken = new Set<string>();
  for (let i = 0; i < Math.max(films.length, series.length) && heroes.length < HERO_MAX; i++) {
    [films[i], series[i]].forEach((it) => {
      if (it && it.backdropPath && !taken.has(it.key) && heroes.length < HERO_MAX) { taken.add(it.key); heroes.push(it); }
    });
  }
  if (!heroes.length) (week || []).map((it: Item, i: number) => Object.assign(it, { heroRank: i + 1 })).filter((it: Item) => it.backdropPath).slice(0, HERO_MAX).forEach((it) => heroes.push(it));
  await Promise.all(heroes.slice(0, 2).map((it) => getDetail(it)));
  const hero = heroes[0] || null;

  const ranked = (items: Item[] | null): [string, number][] => (items || []).slice(0, TOP_COUNT).map((it: Item, i: number): [string, number] => [it.key, i + 1]);
  state.top10 = new Map(ranked(day));
  state.topBadge = new Map();
  [...ranked(listOf(val(4), 'movie')), ...ranked(listOf(val(5), 'tv')), ...ranked(day)].forEach(([key, rank]) => {
    if (!state.topBadge.has(key)) state.topBadge.set(key, rank);
  });
  const all = [...heroes, ...(day || []), ...(week || [])];
  all.forEach(register);
  return {
    hero,
    heroes,
    rows: {
      start: week ? await rankItems(await visibleMore(week.filter((it: Item) => it.poster), 'trending/all/week', 20, (it: Item) => !!it.poster)) : null,
      top: cut(day, 10),
    },
  };
}

function ratedReason(text: string, because?: string) {
  const hit = because && userStore.getRatings().find((r) => r.title === because);
  return hit ? text.replace(because, because + ' (' + starsText(hit.rating) + ')') : text;
}

function useRecs(recs: { date: string; items: Json[] }) {
  const year = new Date().getFullYear();
  const items = recs.items.filter((r: Json) => !r.y || Number(r.y) <= year).map((r: Json) => {
    const c = register(toItem(rawOf(r)));
    c.reason = ratedReason(r.r, r.b);
    return c;
  });
  state.ai = { status: 'ready', items, date: recs.date };
  void rankItems(items).then((ranked) => { if (ranked !== items && state.ai.items === items) { state.ai.items = ranked; renderAI(); } });
}

export async function loadAI() {
  if (state.ai.status === 'loading' || state.ai.status === 'ready') return;
  if (isKidProfile()) { state.ai = { status: 'none', items: [] }; renderAI(); return; }
  state.ai = { status: 'loading', items: [] };
  renderAI();
  let stored = null;
  try {
    stored = await readRecs();
    if (stored && stored.date === todayLocal() && stored.items.length) {
      useRecs(stored);
      renderAI();
      return;
    }
    const seed = recoSeed();
    if (!seed) {
      state.ai = { status: 'none', items: [] };
      renderAI();
      return;
    }
    const json = await recommend(seed.history, seed.liked, { count: RECS_COUNT, exclude: excludeList(), ratings: seed.ratings });
    const fresh = { date: todayLocal(), items: compactItems(json.items || []) };
    if (!fresh.items.length) throw new Error(t('liste vide'));
    await saveRecs(fresh);
    useRecs(fresh);
  } catch (_) {
    if (stored && stored.items.length) useRecs(stored);
    else state.ai = { status: 'error', items: [] };
  }
  renderAI();
}

export async function load() {
  state.status = 'loading';
  renderHome();
  try {
    state.data = isKidProfile() ? await loadKidsHome() : await loadHome();
    state.status = 'ready';
  } catch (err) {
    console.error('[laststream] catalogue indisponible');
    state.status = 'error';
  }
  renderHome();
  if (state.status === 'ready') loadAI();
}

subscribe(() => { if (state.status === 'error' && isConfigured()) void load(); });
const AI_MIN = 8;
export function renderAI() {
  const slot = document.getElementById('ai-slot');
  if (!slot) return;
  paintAI(slot);
  if (state.ai.status !== 'idle' && state.ai.status !== 'loading') settleBlock('ai');
}

function paintAI(slot: HTMLElement) {
  const ai = state.ai;
  if (ai.status === 'none') {
    const start = state.data && keepVisible(state.data.rows.start);
    slot.innerHTML = start && start.length // eslint-disable-line laststream/no-html-sink
      ? section('commencer', t('Pour bien commencer'), start, (l) => row(l.map((it) => posterCard(it)).join('')))
      : '';
    observeTiles(slot);
    return;
  }
  const items = ai.status === 'ready' ? keepVisible(ai.items) : [];
  if (ai.status === 'error' || (ai.status === 'ready' && !items.length)) {
    slot.innerHTML = '';
    return;
  }
  if (ai.status !== 'ready') return;
  const shown = items.slice(0, HOME_ROW_COUNT);
  if (shown.length < AI_MIN && state.data && state.data.rows.start) {
    const have = new Set(shown.map((it) => it.key));
    shown.push(...keepVisible(state.data.rows.start).filter((it) => !have.has(it.key)).slice(0, AI_MIN - shown.length));
  }
  slot.innerHTML = '<section class="row-section" id="ai" aria-labelledby="h-ai"><h2 class="row-title" id="h-ai">' + t('Recommandé pour toi par l’IA') + ' ' + // eslint-disable-line laststream/no-html-sink
    '<a class="row-link" href="#/browse/ai" data-browse="ai">' + t('Tout voir') + '</a></h2>' +
    row(shown.map((it) => posterCard(it, it.reason ? { why: it.reason } : undefined)).join('')) + '</section>';
}

export const socialEnabled = socialAvailable;

export function headerA() {
  return '<header class="topbar">' + brand() +
    '<nav class="nav" aria-label="' + t('Principale') + '">' + mainNavHTML({ social: socialEnabled() }) + '</nav>' +
    topActionsHTML({ kid: isKidProfile(), social: socialEnabled(), server: isServerMode(), owner: canAdmin() }) + '</header>';
}

export function viewA(d: HomeData) {
  const r = d.rows;
  return '<main id="main" class="page-a' + (socialEnabled() ? ' has-rail' : '') + '">' + headerA() + railSlotHTML() + stripSlotHTML() + homeSocialMobileSlotHTML() + heroCarousel(d.heroes) +
    '<div class="rows">' + arrangeHome({
    cont: '<div id="cont-slot">' + continueSection() + '</div>' + homeSocialNowSlotHTML(),
    scenes: '<div id="scenes-slot"></div>',
    later: '<div id="later-slot"></div>',
    chan: '<div id="chan-slot"></div>',
    social: homeSocialSlotHTML(),
    follow: '<div id="follow-slot"></div>',
    ai: '<div id="ai-slot"></div>',
    top: '<div id="top-slot">' + section('top10', t('Top 10 aujourd’hui'), r.top, (l: Item[]) => row(l.map((it: Item, i: number) => topCard(it, i + 1)).join(''))) + '</div>',
    ed: '<div id="ed-slot"></div>',
    feat: '<div id="feat-slot"></div>',
    wk: '<div id="wk-slot"></div>',
    up: '<div id="up-slot"></div>',
    live: '<div id="live-slot"></div>',
    tonight: '<div id="tonight-slot"></div>',
    shows: '<div id="shows-slot"></div>',
    reg: '<div id="reg-slot"></div>',
    svc: '<div id="svc-slot"></div>',
    col: '<div id="col-slot"></div>',
    lib: '<div id="lib-slot"></div>',
  }, { social: socialAvailable(), channels: true, ghost: readyGhost }, '<div id="promo-slot"></div>') +
    '</div></main>';
}

const isTv = () => document.documentElement.dataset.device === 'tv';

function readyGhost(id: string, title?: string) {
  if (isTv() && id !== 'ai') return '';
  if (id === 'top' || id === 'later' || id === 'reg' || id === 'lib' || (id === 'chan' && !channelsOn())) return '';
  return ghostBlock(id, title, id === 'cont' ? 'reprendre' : '');
}

function renderLists() {
  void import('./collections').then((m) => m.renderHomeCollections()).catch(() => false).then((ok) => (ok || state.status !== 'ready' ? undefined : renderServices())).finally(() => { settleBlock('svc'); settleBlock('col'); });
  renderLibrary();
  settleBlock('lib');
  renderLater();
}

export function tabbar(current = 'home') {
  if (socialEnabled()) {
    const n = socialState().badge;
    const tab = (cls: string, attrs: { href?: boolean; html: string }, icon: keyof typeof ICON, label: string, extra = '') =>
      '<' + (attrs.href ? 'a' : 'button type="button"') + ' class="tab' + cls + '"' + attrs.html + '>' + ICON[icon] + '<span class="tab-label">' + label + '</span>' + extra +
      '</' + (attrs.href ? 'a' : 'button') + '>';
    const badge = '<span class="soc-badge tab-badge" data-ens-badge' + (n > 0 ? '' : ' hidden') + '>' + (n > 99 ? '99+' : n) + '</span>';
    const here = (id: string) => (current === id ? ' is-current' : '');
    const curAttr = (id: string) => (current === id ? ' aria-current="page"' : '');
    return '<nav class="tabbar" aria-label="' + t('Navigation principale') + '">' +
      tab(here('home'), { href: true, html: ' href="#/"' + (current === 'home' ? ' data-noop' : ' data-go') + curAttr('home') }, 'home', t('Accueil')) +
      tab(here('search'), { html: ' data-search aria-label="' + t('Rechercher') + '"' + curAttr('search') }, 'search', t('Rechercher')) +
      tab(here('ensemble'), { href: true, html: ' href="#/ensemble" data-go' + curAttr('ensemble') }, 'users', t('Ensemble'), badge) +
      tab(here('library'), { href: true, html: ' href="#/library" data-libnav' + curAttr('library') }, 'list', t('Ma liste')) +
      tab(here('downloads'), { href: true, html: ' href="#/downloads" data-go data-dl-nav' + curAttr('downloads') }, 'download', t('Téléchargés'), downloadsTabBadgeHTML()) + '</nav>';
  }
  const items = TABS.filter(([label]) => !isKidProfile() || (label !== 'Stats' && label !== 'Profil')).map(([label, icon, isHome]) => {
    const on = '#/' + (current === 'home' ? '' : current) === tabHref(label);
    const nav = isHome ? (on ? ' data-noop' : ' data-go') : tabData(label);
    return '<a href="' + tabHref(label) + '"' + nav + ' class="tab' + (on ? ' is-current' : '') + '"' + (on ? ' aria-current="page"' : '') + '>' +
      (icon ? ICON[icon as keyof typeof ICON] : '<span class="avatar avatar-tab" aria-hidden="true">' + esc(initialOf()) + '</span>') +
      '<span class="tab-label">' + t(label) + '</span></a>';
  }).join('');
  return '<nav class="tabbar" aria-label="' + t('Navigation principale') + '">' + items + '</nav>';
}

export const footer = () =>
  '<footer class="foot"><p>' + t('Données films et séries : TMDb. Ce produit utilise l’API TMDb mais n’est ni approuvé ni certifié par TMDb. Notes : MDBList. Recommandations : OpenRouter.') + ' ' + creditsLinkHTML() + '</p></footer>';

export function skeletonView() {
  const rows = isTv() ? ghostBlock('ai') + ghostBlock('top')
    : isKidProfile() ? registryGhosts()
    : arrangeHome({ reg: '<div id="reg-slot">' + registryGhosts() + '</div>' }, { social: socialAvailable(), channels: channelsOn(), ghost: (id, title) => (id === 'reg' ? '' : ghostBlock(id, title)) }, '');
  return '<main id="main" class="sk-page"><p class="sr-only" role="status">' + t('Chargement du catalogue…') + '</p>' +
    '<div class="sk sk-hero"></div><div class="rows">' + rows + '</div></main>';
}

export function errorView() {
  return '<main id="main" class="state-page">' + brand() +
    '<div class="state" role="alert"><p>' + (isConfigured()
      ? t('Impossible de charger le catalogue. Vérifie la connexion à lastAddon, puis réessaie.')
      : t('lastAddon n’est pas configuré. Renseigne son adresse dans les réglages.')) + '</p>' +
    '<button type="button" class="btn btn-primary" data-retry>' + t('Réessayer') + '</button>' +
    '<button type="button" class="btn btn-ghost" data-settings>' + t('Réglages') + '</button></div></main>';
}

const deviceOffline = () => typeof navigator !== 'undefined' && navigator.onLine === false;
const offlineMod = () => import('./offlineHome');
let offlinePrefetched = false;
function prefetchOffline() {
  if (offlinePrefetched || deviceOffline()) return;
  offlinePrefetched = true;
  const go = () => { void offlineMod().catch(() => { offlinePrefetched = false; }); };
  if (typeof requestIdleCallback === 'function') requestIdleCallback(go, { timeout: 5000 }); else setTimeout(go, 2000);
}
let offlineShown = false;
function showOffline() {
  offlineShown = true;
  syncTopbar();
  void offlineMod().then((m) => m.renderOfflineHome(headerA(), deviceOffline(), () => { syncTopbar(); motionHooks.shell(); observeTiles(app); }), () => {
    app.innerHTML = errorView(); // eslint-disable-line laststream/no-html-sink
  });
}
function stopOffline() {
  if (!offlineShown) return;
  offlineShown = false;
  void offlineMod().then((m) => m.stopOfflineHome(), () => {});
}
window.addEventListener('offline', () => { if (homeOnScreen() || (offlineShown && !state.inDetail)) renderHome(); });
window.addEventListener('online', () => { if (offlineShown && !state.inDetail && !app.hidden) void load(); });

export function renderHome() {
  stopHero();
  stopRegistry();
  stopPreview();
  cancelDwell();
  app.setAttribute('aria-busy', String(state.status === 'loading'));
  if (deviceOffline()) { showOffline(); return; }
  stopOffline();
  prefetchOffline();
  openMemory();
  if (state.status === 'loading') {
    app.innerHTML = skeletonView(); // eslint-disable-line laststream/no-html-sink
    return;
  }
  if (state.status === 'error' && isConfigured()) {
    showOffline();
    return;
  }
  if (state.status === 'error') {
    app.innerHTML = errorView(); // eslint-disable-line laststream/no-html-sink
    return;
  }
  const d = visibleHome(state.data);
  const held = !!app.querySelector('.hg');
  homeStale = false;
  startHomeLive();
  app.innerHTML = (d.kids ? viewKids(d) : viewA(d)) + footer(); // eslint-disable-line laststream/no-html-sink
  if (held) app.querySelectorAll<HTMLElement>('.row-section').forEach((el) => { el.dataset.mSeen = '1'; });
  watchGhosts(app);
  syncTopbar();
  motionHooks.shell();
  hydrateContinue(document.getElementById('cont-slot'));
  void refreshHome(true);
  renderAI();
  if (!state.data.kids) void import('./collections').then((m) => m.renderFeatured()).catch(() => false).finally(() => settleBlock('feat'));
  void renderLive().finally(() => settleBlock('live'));
  if (!state.data.kids) { void import('./calendar').then((m) => m.renderFollowRow()).catch(() => undefined).finally(() => settleBlock('follow')); renderTvRows(); void import('./cloud-promo').then((m) => m.renderCloudPromo(), () => {}); void import('./homeEditorial').then((m) => m.mountHomeEditorial(), () => ['ed', 'wk', 'up'].forEach(settleBlock)); void import('./homeScenes').then((m) => m.mountHomeScenes(), () => settleBlock('scenes')); void import('./recapCard').then((m) => m.mountRecapCard(), () => {}); void import('./onboarding').then((m) => m.mountOnboarding(), () => {}); void import('./featureHome').then((m) => m.mountFeatureHome(), () => {}); void import('./homeCustom').then((m) => m.mountHomeCustom({ rerender: renderHome, onScreen: homeOnScreen }), () => {}); if (channelsOn()) mountChan(); }
  observeTiles(app);
  initHomeVirtualizer(app);
  setupPreviews();
  if (!state.data.kids) { mountRail(); mountHomeSocial(); syncContinueSocial(true); watchHeroSocial(() => (state.data && state.data.heroes) || []); }
  if (state.data.kids) {
    initHero(d.heroes, kidHeroLabel());
    renderLibrary();
    renderLater();
    startRegistry({ seen: d.heroes.map((x: Item) => x.key) });
  } else {
    initHero(d.heroes);
    if (!isTv()) renderLists();
    startRegistry({ seen: d.heroes.map((x: Item) => x.key), onDone: isTv() ? renderLists : undefined });
  }
}
export const initialOf = () => (userStore.currentProfile().name || '?').slice(0, 1).toUpperCase();
const statsTab = (label: string) => label === 'Stats' && !isKidProfile();
export const tabHref = (label: string) => (label === 'Bibliothèque' ? '#/library' : label === 'Amis' ? '#/friends' : label === 'Profil' ? '#/settings' : label === 'Rechercher' ? '#/search' : statsTab(label) ? '#/stats' : '#/');
export const tabData = (label: string) => (label === 'Bibliothèque' ? ' data-libnav' : label === 'Amis' ? ' data-go' : label === 'Profil' ? ' data-settings' : label === 'Rechercher' ? ' data-go' : statsTab(label) ? ' data-go' : ' data-noop');

export function recoSeed() {
  const seen = new Set<string>();
  const history: HistoryEntry[] = [];
  const add = (e: Json) => {
    const k = e.type + ':' + e.id;
    if (!e.title || seen.has(k)) return;
    seen.add(k);
    history.push({ title: e.title, year: Number(e.year) || null, type: e.type });
  };
  userStore.continueWatching(10).forEach(add);
  userStore.getLibrary().sort((a, b) => b.addedAt - a.addedAt).forEach(add);
  userStore.getRatings().forEach((r) => add({ ...r, type: r.type }));
  if (!history.length) return null;
  const ratings = userStore.getRatings().slice(0, 100).map((r) => ({ title: r.title, year: Number(r.year) || null, type: r.type, rating: r.rating })).filter((r) => r.title);
  return { history: history.slice(0, 10), liked: history.slice(0, 3), ratings };
}

function continueList() {
  const real = keepVisible(userStore.continueWatching()).filter((p) => !isSeriesEnded(p));
  if (!channelsOn() || isKidProfile()) return real;
  const yt = videoResumeList().map((v) => ({ kind: 'yt', key: 'yt:' + v.id, id: v.id, title: v.t, channel: v.c, position: v.pos, duration: v.dur, updatedAt: v.at }));
  return yt.length ? [...real, ...yt].sort((a, b) => b.updatedAt - a.updatedAt) : real;
}

export function continueSection() {
  const real = continueList();
  if (!real.length) return '';
  return section('reprendre', t('Reprendre la lecture'), real, (l) => row(l.map(continueCardHTML).join('')));
}

const cardOf = (html: string) => {
  const tpl = document.createElement('template');
  tpl.innerHTML = html; // eslint-disable-line laststream/no-html-sink
  return tpl.content.firstElementChild as Element;
};

function syncContinueSocial(fresh: boolean) {
  if (!socialAvailable()) return;
  void import('./continueSocial').then((m) => (fresh ? m.mountContinueSocial() : m.loadContinueSocial())).catch(() => undefined);
}

export function renderContinue() {
  const slot = document.getElementById('cont-slot');
  if (!slot) return;
  const list = continueList();
  if (!list.length) { slot.innerHTML = ''; return; }
  const rowEl = slot.querySelector('.row');
  if (!rowEl) {
    slot.innerHTML = continueSection(); // eslint-disable-line laststream/no-html-sink
    observeTiles(slot);
    hydrateContinue(slot);
    syncContinueSocial(false);
    return;
  }
  const have = new Map(Array.from(rowEl.querySelectorAll<HTMLElement>('.cont-card')).map((c) => [c.dataset.resume, c]));
  const nodes = list.map((p) => {
    const old = have.get(p.key);
    return old && old.dataset.sig === continueSig(p) ? old : cardOf(continueCardHTML(p));
  });
  const cur = Array.from(rowEl.children);
  if (nodes.length === cur.length && nodes.every((n, i) => n === cur[i])) return;
  keepRowState(slot, () => rowEl.replaceChildren(...nodes), 'data-resume');
  observeTiles(slot);
  hydrateContinue(slot);
  syncContinueSocial(false);
}

const homeOnScreen = () => !!document.getElementById('cont-slot') && !app.hidden && !state.inDetail;
let homeStale = false;

function syncHomeData() {
  if (!homeOnScreen()) return;
  if (isPlayerOpen()) { homeStale = true; return; }
  homeStale = false;
  renderContinue();
  renderLibrary();
  renderLater();
}

window.addEventListener(RESUME_EVENT, () => syncHomeData());

onDataEvent((e) => {
  if (e.kind === 'player') { if (homeStale) syncHomeData(); void refreshHome(true); return; }
  syncHomeData();
});
onHomeChange(syncHomeData);

const REMOTE_EVERY_MS = 60_000;
let remoteAt = 0;
let remoteBusy = false;
let remoteAgain = false;

async function refreshHome(force = false) {
  if (document.hidden || !homeOnScreen()) return;
  if (remoteBusy) { if (force) remoteAgain = true; return; }
  if (!force && Date.now() - remoteAt < 5000) return;
  remoteAt = Date.now();
  remoteBusy = true;
  try {
    await refreshRemote();
  } catch (_) {
  } finally {
    remoteBusy = false;
    if (remoteAgain) { remoteAgain = false; void refreshHome(true); }
  }
}

let liveTimer = 0;
let liveAc: AbortController | null = null;

function attachLive() {
  liveAc = new AbortController();
  const { signal } = liveAc;
  document.addEventListener('resume', () => { void refreshHome(true); }, { signal });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) void refreshHome(); }, { signal });
  window.addEventListener('focus', () => { void refreshHome(); }, { signal });
}
attachLive();

export function startHomeLive() {
  if (!liveAc) attachLive();
  if (!liveTimer) liveTimer = window.setInterval(() => { void refreshHome(); }, REMOTE_EVERY_MS);
}

export function stopHomeLive() {
  clearInterval(liveTimer);
  liveTimer = 0;
  liveAc?.abort();
  liveAc = null;
}
