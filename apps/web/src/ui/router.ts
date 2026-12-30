/* Port du prototype (voir tools/port-prototype.mjs). */
import { listIdFrom, shareCodeFrom } from './shareModel';
import { joinRouteOf } from '../party/join';
import { canAdmin, hasCommunity, isForumVisitor, isKidProfile, kidSection } from '../data/auth';
import { channelsOn } from '../data/flags';
import { browseAllowed, showBrowse } from './registry';
import { app, detailEl } from './dom';
import { showFiche, teardownFiche } from './fiche';
import { ensembleTabOf } from './ensembleTabs';
import { ficheHash, parseFicheHash } from './ficheRoute';
import { topBar } from './fragments';
import { closeHover } from './hover';
import { renderContinue, renderHome, startHomeLive, stopHomeLive } from './home';
import { onDataEvent } from '../data/events';
import { consumeLayoutDirty } from '../data/homeLayout';
import { notifyHomeChange, onHomeChange } from '../data/homeFilters';
import { unlockRoute } from '../data/features';
import { renderLater, renderLibrary } from './library';
import { closeModal } from './modal';
import { closePlayer } from './player';
import { cancelDwell, setupPreviews, stopPreview } from './preview';
import { parseAddonHash, resolveAddonSlug } from './addonRoutes';
import { showService, showServices } from './services';
import { state } from './state';
import { showShow, showShowsPage, renderTvRows } from './shows';
import { renderLive, showTvLive } from './tv';
import { t as tr } from '../i18n';
import { motionHooks } from './motionHooks';
import { reloadIfNewBuild } from './staleBuild';
import type { Json } from '../data/lt';

/** Vue chargée à la demande : chargeur qui retient le module, `ok` une fois chargé. */
type Lazy<M> = (() => Promise<M>) & { ok?: number };
/** Route reconnue (adresse #/…) : objet de parseRoute, champs selon `kind`. */
type Route = Json;

// Vues chargées à la première ouverture (import dynamique) : hors du premier chargement de l'application (LAST-129).
const loaded: Record<string, Json> = {}; // modules déjà chargés : leurs fonctions de démontage ne s'appellent que s'ils le sont
const lazyView = <M>(name: string, loader: () => Promise<M>): Lazy<M> => { const f: Lazy<M> = () => loader().then((m) => { loaded[name] = m; f.ok = 1; return m; }); return f; };
const lazy = {
  library: lazyView('library', () => import('./libraryPage')),
  hidden: lazyView('hidden', () => import('./hidden')),
  homeEdit: lazyView('homeEdit', () => import('./homeEdit')),
  stats: lazyView('stats', () => import('./stats')),
  taste: lazyView('taste', () => import('./taste')),
  retro: lazyView('retro', () => import('./retro')),
  friendLibrary: lazyView('friendLibrary', () => import('./friendLibrary')),
  friendsWall: lazyView('friendsWall', () => import('./friendsWall')),
  sharedList: lazyView('sharedList', () => import('./sharedList')),
  publicTitle: lazyView('publicTitle', () => import('./publicTitle')),
  parties: lazyView('parties', () => import('./parties')),
  ensemble: lazyView('ensemble', () => import('./ensemble')),
  socialProfile: lazyView('socialProfile', () => import('./socialProfile')),
  partyjoin: lazyView('partyjoin', () => import('./partyjoin')),
  admin: lazyView('admin', () => import('./admin')),
  recs: lazyView('recs', () => import('./recs-ui')),
  search: lazyView('search', () => import('./search')),
  downloads: lazyView('downloads', () => import('./downloads')),
  person: lazyView('person', () => import('./person')),
  collections: lazyView('collections', () => import('./collections')),
  discover: lazyView('discover', () => import('./discover')),
  addonCatalog: lazyView('addonCatalog', () => import('./addonCatalogPage')),
  addonFiche: lazyView('addonFiche', () => import('./addonFiche')),
  hubs: lazyView('hubs', () => import('./hubs')),
  settings: lazyView('settings', () => import('./settings')),
  calendar: lazyView('calendar', () => import('./calendarPage')),
  forum: lazyView('forum', () => import('./forum')),
  pick: lazyView('pick', () => import('./pick')),
  scenes: lazyView('scenes', () => import('./scenes')),
  channels: lazyView('channels', () => import('./channels/page')),
  words: lazyView('words', () => import('./words')),
  tvHub: lazyView('tvHub', () => import('./tvHub')),
  device: lazyView('device', () => import('./deviceApprove')),
  features: lazyView('features', () => import('./featuresPage')),
};
/** Navigation en cours : un module qui arrive après une autre navigation n'affiche plus rien. */
let navToken = 0;
/** Abandonne la vue chargée à la demande encore en route (navigation ailleurs ou retour à l'accueil). */
function cancelPendingView() { navToken++; }
/** Page qui n'a pas pu être chargée (réseau, module introuvable) : menu du haut, message, Réessayer et Retour à l'accueil. */
function showLoadError() {
  const el = detailEl;
  if (!el) return;
  // eslint-disable-next-line laststream/no-html-sink -- HTML fixe (barre du haut + textes traduits)
  el.innerHTML = topBar(false) + '<div class="load-error" role="alert"><p>' + tr('Impossible de charger cette page.') + '</p><div class="load-error-actions"><button type="button" class="btn" data-load-retry>' + tr('Réessayer') + '</button><button type="button" class="btn btn-ghost" data-load-home>' + tr('Retour à l’accueil') + '</button></div></div>';
  const b = el.querySelector('button[data-load-retry]');
  if (b) { b.addEventListener('click', () => { void retryLoad(); }); (b as HTMLButtonElement).focus({ preventScroll: true }); }
  el.querySelector('[data-load-home]')?.addEventListener('click', () => { location.hash = '#/'; });
}
/** « Réessayer » : nouvelle version en ligne → rechargement dessus ; sinon, en ligne, rechargement complet (le navigateur garde
 * en mémoire l'échec d'un import, le redemander tel quel échouerait encore) ; hors ligne, nouvel essai de la route. */
async function retryLoad() {
  if (await reloadIfNewBuild()) return;
  if (navigator.onLine !== false) location.reload(); else route();
}
/** Charge la vue puis l'ouvre, sauf si l'utilisateur a navigué ailleurs entre-temps ; un échec de chargement s'affiche. */
function open<M>(load: Lazy<M>, run: (m: M) => void) {
  cancelPendingView();
  const token = navToken;
  const done = motionHooks.navProgress(); // barre fine en haut si le module tarde (réseau lent)
  // Première ouverture : squelette animé tout de suite, jamais d'écran vide ni de la page précédente pendant le chargement.
  // eslint-disable-next-line laststream/no-html-sink -- HTML fixe
  if (!load.ok) detailEl.innerHTML = topBar(false) + '<div class="sk-view" aria-busy="true"><span class="sk sk-title"></span><span class="sk sk-line"></span><div class="row">' + '<span class="sk sk-card"></span>'.repeat(5) + '</div></div>';
  load().then((m) => { done(); if (token === navToken && m) run(m); }, () => { done(); if (token === navToken) { showLoadError(); void reloadIfNewBuild(); } });
}
const teardownDownloads = () => loaded.downloads?.teardownDownloads();
const teardownPartyJoin = () => loaded.partyjoin?.teardownPartyJoin();
const teardownForum = () => loaded.forum?.teardownForum();
const teardownPick = () => loaded.pick?.teardownPick();
const teardownScenes = () => loaded.scenes?.teardownScenes();
const teardownRetro = () => loaded.retro?.teardownRetro();
const teardownChannels = () => loaded.channels?.teardownChannels();
const teardownWords = () => loaded.words?.teardownWords();
const teardownTvHub = () => loaded.tvHub?.teardownTvHub();
const teardownFeatures = () => loaded.features?.teardownFeatures();

/** Page d'addon ouverte (catalogue ou fiche) : son `destroy()` est appelé en la quittant (voir teardownAddonView). */
let addonView: { destroy(): void } | null = null;

/** Page d'addon quittée : arrêt de son défilement ou de ses chargements, puis remise à zéro de l'état de fiche. */
function teardownAddonView() {
  if (!addonView) return;
  addonView.destroy();
  addonView = null;
  teardownFiche();
}

export function go(url: string, opener?: Element | null) {
  closeHover();
  if (state.inDetail) {
    if (state.kind === 'fiche' && /^#\/(movie|tv)\//.test(url)) location.replace(url); // fiche -> fiche : ne pas empiler l'historique
    else { state.depth = Math.max(state.depth, 1); location.hash = url; }
  } else {
    state.lastFocus = opener || document.activeElement;
    state.depth = 1;
    location.hash = url;
  }
}

export function showView(r: Route) {
  cancelPendingView(); // une vue chargée à la demande encore en route est abandonnée
  if (r.kind === 'service') showService(r.slug);
  else if (r.kind === 'services') showServices();
  else if (r.kind === 'collections') open(lazy.collections, (m) => { void m.showCollections(r.cat); });
  else if (r.kind === 'collection') open(lazy.collections, (m) => { void m.showCollection(r.id); });
  else if (r.kind === 'discover') open(lazy.discover, (m) => m.showDiscover());
  else if (r.kind === 'pick') open(lazy.pick, (m) => m.showPick(r.view, r.mood));
  else if (r.kind === 'scenes') open(lazy.scenes, (m) => m.showScenes(r.id));
  else if (r.kind === 'ch') open(lazy.channels, (m) => m.showRoute(r.h));
  else if (r.kind === 'library') open(lazy.library, (m) => m.showLibrary());
  else if (r.kind === 'hidden') open(lazy.hidden, (m) => m.showHidden());
  else if (r.kind === 'homeedit') open(lazy.homeEdit, (m) => m.showHomeEdit());
  else if (r.kind === 'stats') open(lazy.stats, (m) => m.showStats());
  else if (r.kind === 'taste') open(lazy.taste, (m) => m.showTaste());
  else if (r.kind === 'words') open(lazy.words, (m) => m.showWords());
  else if (r.kind === 'device') open(lazy.device, (m) => m.showDeviceApprove(r.code));
  else if (r.kind === 'features') open(lazy.features, (m) => m.showFeatures());
  else if (r.kind === 'retro') open(lazy.retro, (m) => m.showRetro(r.year, r.month));
  else if (r.kind === 'friends') open(lazy.friendsWall, (m) => m.showFriendsWall());
  else if (r.kind === 'friend') open(lazy.friendLibrary, (m) => m.showFriendLibrary(r.id));
  else if (r.kind === 'socialprofile') open(lazy.socialProfile, (m) => m.showSocialProfile());
  else if (r.kind === 'ensemble') open(lazy.ensemble, (m) => m.showEnsemble(r.tab));
  else if (r.kind === 'list') open(lazy.sharedList, (m) => m.showSharedList(r.id));
  else if (r.kind === 'sharelink') open(lazy.publicTitle, (m) => m.showShareLink(r.code));
  else if (r.kind === 'party') open(lazy.parties, (m) => m.showParty(r.id));
  else if (r.kind === 'partyjoin') open(lazy.partyjoin, (m) => m.showPartyJoin(r.id, r.token));
  else if (r.kind === 'settings') open(lazy.settings, (m) => m.showSettings(r.cat, true));
  else if (r.kind === 'admin') open(lazy.admin, (m) => m.showAdmin());
  else if (r.kind === 'forum') open(lazy.forum, (m) => m.showForum(r.view, r.id));
  else if (r.kind === 'browse') { if (r.id === 'ai') open(lazy.recs, (m) => m.showAiBrowse()); else showBrowse(r.id); }
  else if (r.kind === 'search') open(lazy.search, (m) => m.showSearch());
  else if (r.kind === 'calendar') open(lazy.calendar, (m) => m.showCalendar());
  else if (r.kind === 'person') open(lazy.person, (m) => m.showPerson(r.id));
  else if (r.kind === 'tvlive') showTvLive({ fav: !!r.fav });
  else if (r.kind === 'tele') open(lazy.tvHub, (m) => m.showRoute(r.view));
  else if (r.kind === 'shows') showShowsPage();
  else if (r.kind === 'show') showShow(r.id);
  else if (r.kind === 'hub') open(lazy.hubs, (m) => m.showHub(r.id));
  else if (r.kind === 'downloads') open(lazy.downloads, (m) => m.showDownloads());
  else if (r.kind === 'addonCatalog') open(lazy.addonCatalog, (m) => { addonView = m.showAddonCatalog(detailEl, { addonKey: r.addonKey, type: r.type, catId: r.catId }); });
  else if (r.kind === 'addonFiche') open(lazy.addonFiche, (m) => { addonView = m.showAddonFiche(detailEl, { addonKey: r.addonKey, type: r.type, id: r.id }); });
  else showFiche(r.type, r.id, r.season != null ? { s: r.season, e: r.episode } : null);
}
export function applyRestore() {
  if (state.restoreY == null) return;
  const y = state.restoreY;
  state.restoreY = null;
  window.scrollTo(0, y);
  setTimeout(() => window.scrollTo(0, y), 500);
}
export function parseRoute() {
  const r = parseRouteRaw();
  // Console d'administration : propriétaire, session serveur, profil non enfant. Sinon la route n'existe pas (retour à l'accueil).
  if (r && r.kind === 'admin' && !canAdmin()) {
    try { history.replaceState(null, '', location.pathname + location.search); } catch (_) { /* adresse inchangée */ }
    return null;
  }
  // Profil enfant : ni réglages ni TV en direct, ni amis ni salons publics (un salon privé s'ouvre par son lien).
  if (r && isKidProfile() && (r.kind === 'settings' || r.kind === 'hidden' || r.kind === 'homeedit' || r.kind === 'stats' || r.kind === 'taste' || r.kind === 'retro' || r.kind === 'friends' || r.kind === 'friend' || r.kind === 'socialprofile' || r.kind === 'list' || r.kind === 'ensemble' || r.kind === 'forum' || (r.kind === 'tvlive' && !kidSection('tv')) || r.kind === 'calendar' || r.kind === 'shows' || r.kind === 'show' || r.kind === 'tele' || r.kind === 'collections' || r.kind === 'collection' || r.kind === 'discover' || r.kind === 'scenes' || r.kind === 'downloads' || r.kind === 'hub' || r.kind === 'device')) return null;
  // Chaînes YouTube et Twitch (flag « youtube-twitch ») : ni profil enfant, ni flag coupé.
  if (r && r.kind === 'ch' && (isKidProfile() || !channelsOn())) return null;
  // Forum : service en ligne seulement (serveur auto-hébergé : désactivé).
  // Visiteur du forum (sans compte ou sans abonnement) : lecture seule, avant la connexion.
  if (r && r.kind === 'forum' && !hasCommunity() && !isForumVisitor()) return null;
  if (r && r.kind === 'browse' && !(r.id === 'ai' ? !isKidProfile() : browseAllowed(r.id as string))) return null;
  // Pages d'addon (catalogue, fiche) : refusées sur le profil enfant, comme le navigateur.
  if (r && (r.kind === 'addonCatalog' || r.kind === 'addonFiche') && isKidProfile()) return null;
  return r;
}

function parseRouteRaw() {
  const h = location.hash || '';
  const fiche = parseFicheHash(h);
  if (fiche) return { kind: 'fiche', ...fiche };
  // Adresse d'un addon (#/addon/<slug>/…) : le slug donne la clé du registre, null si l'addon n'est plus activé (la page le dit).
  const addon = parseAddonHash(h);
  if (addon) {
    const addonKey = resolveAddonSlug(addon.addonSlug);
    return addon.kind === 'catalog'
      ? { kind: 'addonCatalog', addonKey, type: addon.type, catId: addon.catId }
      : { kind: 'addonFiche', addonKey, type: addon.type, id: addon.id };
  }
  let r = /^#\/service\/([a-z0-9-]{1,40})$/.exec(h);
  if (r) return { kind: 'service', slug: r[1] };
  r = /^#\/person\/(\d{1,9})$/.exec(h);
  if (r) return { kind: 'person', id: r[1] };
  if (h === '#/services') return { kind: 'services' };
  r = /^#\/collections(?:\/([A-Za-z0-9_-]{1,64}))?$/.exec(h);
  if (r) return { kind: 'collections', cat: r[1] || '' };
  r = /^#\/collection\/([A-Za-z0-9_-]{1,64})$/.exec(h);
  if (r) return { kind: 'collection', id: r[1] };
  if (h === '#/discover') return { kind: 'discover' };
  r = /^#\/choisir(?:\/(swipe|ensemble|duel)|\/humeur\/([a-z]{1,20}))?$/.exec(h);
  if (r) return { kind: 'pick', view: r[1] || '', mood: r[2] || '' };
  r = /^#\/scenes(?:\/([a-z0-9-]{1,40}))?$/.exec(h);
  if (r) return { kind: 'scenes', id: r[1] || '' };
  if (h === '#/library') return { kind: 'library' };
  if (h === '#/hidden') return { kind: 'hidden' };
  if (h === '#/accueil/modifier') return { kind: 'homeedit' };
  if (h === '#/stats') return { kind: 'stats' };
  if (h === '#/gout') return { kind: 'taste' };
  if (h === '#/mots') return { kind: 'words' };
  // Connexion d'un appareil par QR code : #/appareil (saisie du code) ou #/appareil/<code> (lien du QR code).
  r = /^#\/appareil(?:\/([A-Za-z0-9-]{1,12}))?$/.exec(h);
  if (r) return { kind: 'device', code: r[1] || '' };
  if (h === '#/fonctions') return { kind: 'features' };
  r = /^#\/retro(?:\/(20\d\d)(?:-(0[1-9]|1[0-2]))?)?$/.exec(h);
  if (r) return { kind: 'retro', year: r[1] ? Number(r[1]) : 0, month: r[2] ? Number(r[2]) : 0 };
  if (h === '#/friends') return { kind: 'friends' };
  r = /^#\/friend\/([A-Za-z0-9_-]{3,32})$/.exec(h);
  if (r) return { kind: 'friend', id: r[1] };
  if (h === '#/social/profile') return { kind: 'socialprofile' };
  const listId = listIdFrom(h);
  if (listId) return { kind: 'list', id: listId };
  // Lien public d'un titre recommandé : #/t/<code> (ou /t/<code> servi par le Worker), sans session.
  const shareCode = shareCodeFrom(h, '');
  if (shareCode) return { kind: 'sharelink', code: shareCode };
  // Ensemble : #/ensemble[/<onglet>]. L'ancienne adresse #/parties y mène (route() la remplace dans la barre d'adresse).
  if (h === '#/parties') return { kind: 'ensemble', tab: 'maintenant', redirect: '#/ensemble' };
  r = /^#\/ensemble(?:\/([a-z-]{1,20}))?$/.exec(h);
  if (r && (!r[1] || ensembleTabOf(r[1]))) return { kind: 'ensemble', tab: r[1] || 'maintenant' };
  r = /^#\/party\/([A-Za-z0-9_-]{1,64})$/.exec(h);
  if (r) return { kind: 'party', id: r[1] };
  // Invitation d'un invité (sans compte) : #/party/join/<id>?t=<jeton>.
  const join = joinRouteOf(h);
  if (join) return { kind: 'partyjoin', id: join.roomId, token: join.token };
  // Réglages : #/settings[/<catégorie>] (la catégorie est vérifiée par la page ; inconnue, elle ouvre la première).
  r = /^#\/settings(?:\/([a-z]{1,20}))?$/.exec(h);
  if (r) return { kind: 'settings', cat: r[1] || '' };
  if (h === '#/downloads') return { kind: 'downloads' };
  if (h === '#/admin') return { kind: 'admin' };
  // Forum communautaire (LAST-1651) : accueil, catégorie, sujet, nouveau sujet, modération.
  if (h === '#/forum') return { kind: 'forum', view: 'home', id: '' };
  if (h === '#/forum/mod') return { kind: 'forum', view: 'mod', id: '' };
  r = /^#\/forum\/(c|t|new)(?:\/([A-Za-z0-9_-]{1,40}))?$/.exec(h);
  if (r && (r[1] === 'new' || r[2])) return { kind: 'forum', view: r[1] === 'c' ? 'cat' : r[1] === 't' ? 'topic' : 'new', id: r[2] || '' };
  r = /^#\/browse\/([a-z-]{1,20})$/.exec(h);
  if (r) return { kind: 'browse', id: r[1] };
  if (h === '#/search') return { kind: 'search' };
  if (h === '#/calendar') return { kind: 'calendar' };
  // Chaînes YouTube et Twitch : #/chaines(/yt|/tw|/tv), #/video/yt/<id>, #/live/tw/<login>, espace Streaming
  // #/streaming(/live|/videos|/plus-tard) (détail dans channels/page.ts).
  if (/^#\/(chaines(\/(yt|tw|tv))?|video\/yt\/[\w-]{11}|live\/tw\/[a-z0-9_]{3,25}|streaming(\/(live|videos|plus-tard))?)$/.test(h)) return { kind: 'ch', h };
  // Espace TV : #/tele (en direct), #/tele/soir (soirée), #/tele/chaines (guide ouvert sur les favoris, sans onglet à part).
  if (h === '#/tele/chaines') return { kind: 'tvlive', fav: true };
  r = /^#\/tele(?:\/(soir))?$/.exec(h);
  if (r) return { kind: 'tele', view: r[1] || '' };
  if (h === '#/emissions') return { kind: 'shows' };
  r = /^#\/(films|series|documentaires)$/.exec(h);
  if (r) return { kind: 'hub', id: r[1] };
  r = /^#\/emission\/(\d{1,9}|epg:[a-z0-9-]{1,200})$/.exec(h);
  if (r) return { kind: 'show', id: r[1] };
  return h === '#/tv-live' ? { kind: 'tvlive' } : null;
}

/** Routes de parcours mises en cache LRU (2 max) pour un retour instantané (0 ms, focus et défilement conservés). */
const CACHEABLE_BROWSE = new Set(['#/films', '#/series', '#/documentaires', '#/search']);
const VIEW_CACHE_MAX = 2;
interface CachedView { nodes: Node[]; scrollY: number; focus: HTMLElement | null; title: string; kind: string }
const viewCache = new Map<string, CachedView>();

const homeDirty = { library: false, later: false, cont: false, filters: false };

export function clearViewCache(): void {
  viewCache.clear();
}

onDataEvent((e) => {
  if (e.kind === 'profile') clearViewCache();
  if (!state.inDetail) return;
  if (e.kind === 'library') homeDirty.library = true;
  else if (e.kind === 'later') homeDirty.later = true;
  else if (e.kind === 'progress' || e.kind === 'player') homeDirty.cont = true;
  else if (e.kind === 'watched' || e.kind === 'profile') {
    homeDirty.library = true;
    homeDirty.later = true;
    homeDirty.cont = true;
    homeDirty.filters = true;
  }
});
onHomeChange(() => { if (state.inDetail) homeDirty.filters = true; });
if (typeof window !== 'undefined') window.addEventListener('ls-trim-memory', clearViewCache);

function saveBrowseCache(prevHash: string): void {
  if (!state.inDetail || !CACHEABLE_BROWSE.has(prevHash) || !detailEl.childNodes.length) return;
  if (detailEl.querySelector('.sk-view, .load-error')) return;
  const focus = detailEl.contains(document.activeElement) ? (document.activeElement as HTMLElement) : null;
  viewCache.delete(prevHash);
  viewCache.set(prevHash, { nodes: Array.from(detailEl.childNodes), scrollY: window.scrollY, focus, title: document.title, kind: state.kind });
  if (viewCache.size > VIEW_CACHE_MAX) {
    const oldest = viewCache.keys().next().value;
    if (oldest !== undefined) viewCache.delete(oldest);
  }
  detailEl.replaceChildren();
}

function restoreBrowseCache(hash: string): boolean {
  const entry = viewCache.get(hash);
  if (!entry) return false;
  viewCache.delete(hash);
  detailEl.replaceChildren(...entry.nodes);
  document.title = entry.title;
  state.kind = entry.kind;
  state.restoreY = null;
  window.scrollTo(0, entry.scrollY);
  if (entry.focus && entry.focus.isConnected) entry.focus.focus({ preventScroll: true });
  return true;
}

function scheduleIdle(fn: () => void): void {
  if (typeof requestIdleCallback === 'function') requestIdleCallback(fn, { timeout: 1500 });
  else setTimeout(fn, 60);
}

function syncDirtyHomeRows(): void {
  if (homeDirty.library) { homeDirty.library = false; renderLibrary(); }
  if (homeDirty.later) { homeDirty.later = false; renderLater(); }
  if (homeDirty.cont) { homeDirty.cont = false; renderContinue(); }
  if (homeDirty.filters) { homeDirty.filters = false; notifyHomeChange(); }
  scheduleIdle(() => { if (!state.inDetail) { renderLive(); renderTvRows(); } });
}

function returnToHome(prevHash: string): void {
  cancelPendingView(); // retour à l'accueil : une vue encore en chargement ne doit pas s'afficher dessus
  closeModal(true);
  if (!state.inDetail) return;
  saveBrowseCache(prevHash);
  startHomeLive(); // accueil de nouveau affiché : resynchronisation et écouteurs repris
  teardownFiche();
  state.inDetail = false;
  state.depth = 0;
  detailEl.hidden = true;
  detailEl.replaceChildren();
  app.hidden = false;
  document.title = 'Laststream';
  if (consumeLayoutDirty() && state.status === 'ready') renderHome(); // accueil réorganisé pendant l'absence : redessiné
  window.scrollTo(0, state.homeScroll);
  setupPreviews();
  syncDirtyHomeRows();
  motionHooks.returnView(app);
  const t = state.lastFocus as HTMLElement | null;
  state.lastFocus = null;
  if (t && t.isConnected && t.focus) t.focus({ preventScroll: true });
}

export function route() {
  closeHover();
  closePlayer(true);
  const prevHash = state.curHash;
  if (prevHash) state.scrolls.set(prevHash, window.scrollY);
  const pop = state.popping;
  state.popping = false;
  state.curHash = location.hash || '';
  state.restoreY = pop && state.scrolls.has(state.curHash) ? state.scrolls.get(state.curHash) : null;
  const r = parseRoute();
  unlockRoute(r); // tableau des fonctions : Ce soir ?, Calendrier, Scènes cultes… comptent dès la page ouverte
  // #/parties est devenue #/ensemble : l'adresse est remplacée (pas d'entrée d'historique en plus) puis la route rejouée.
  if (r && r.redirect) {
    location.replace(r.redirect);
    return;
  }
  if (!r || r.kind !== 'partyjoin') teardownPartyJoin();
  teardownDownloads(); // téléchargements : abonnement de la vue quittée libéré (la vue suivante se réabonne)
  teardownAddonView(); // page d'addon quittée : défilement et chargements arrêtés
  teardownForum(); // forum quitté : un chargement en cours n'affiche plus rien
  teardownPick(); // choisir pour moi : relève des séances et bande-annonce arrêtées
  teardownScenes(); // scènes cultes : carrousel arrêté, fenêtre de scène fermée
  teardownRetro(); // rétrospective quittée : écrans plein écran fermés
  teardownChannels(); // chaînes YouTube et Twitch : lecteurs officiels et écouteurs arrêtés
  teardownWords(); // carnet de mots quitté : extrait sonore arrêté
  teardownTvHub(); // espace TV quitté : plus de mise à jour des barres de progression
  teardownFeatures(); // tableau des fonctions quitté : plus de mise à jour aux déblocages
  if (r) {
    if (prevHash && prevHash !== state.curHash) saveBrowseCache(prevHash);
    stopHomeLive(); // accueil masqué par la vue ouverte : pas de resynchronisation ni d'écouteurs d'accueil pendant ce temps
    if (!state.inDetail) {
      state.homeScroll = window.scrollY;
      state.inDetail = true;
      stopPreview();
      cancelDwell();
      app.hidden = true;
      detailEl.hidden = false;
    }
    closeModal(true);
    if (!CACHEABLE_BROWSE.has(state.curHash) || !restoreBrowseCache(state.curHash)) {
      window.scrollTo(0, 0);
      showView(r);
    }
    motionHooks.enterView(detailEl);
  } else {
    returnToHome(prevHash);
  }
}

/** Ouvre la fiche d'un titre ; `ep` ({ season, episode }) : série ouverte sur cet épisode. */
export function openItem(key: string, opener?: Element | null, ep?: Parameters<typeof ficheHash>[2]) {
  const it = state.byKey.get(key);
  if (!it) return;
  go(ficheHash(it.type, it.id, ep), opener);
}

export function goBack() {
  if (state.depth > 0) history.back();
  else location.hash = '#/';
}
