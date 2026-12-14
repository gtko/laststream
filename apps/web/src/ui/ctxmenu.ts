/* Menu contextuel de toute l'application : titres, épisodes, chaînes, personnes.
 * Ouverture : clic droit, appui long (500 ms), bouton « … » des tuiles, Maj+F10 / touche Menu.
 * Hors de nos éléments, le menu natif du navigateur reste disponible (sélection de texte, champs de saisie). */
import type { Json } from '../data/lt';
import { userStore } from '../data/userStore';
import { isHiddenKey } from '../data/homeFilters';
import { isKidProfile, isServerMode } from '../data/auth';
import { LastAddonError } from '../data/errors';
import { shareBase } from '../data/shareBase';
import { UserApiError } from '../data/userApi';
import { toggleHidden } from './homeprefs';
import { fetchFull } from './ficheModel';
import { getDetail } from './catalog';
import { isFuture } from './dates';
import { runOnce, TOGGLE_COOLDOWN_MS } from './busy';
import { toast, toastError } from './dom';
import { downloadsAllowed, ficheDownloadMenuItems, startDownload } from './downloadBtn';
import { platformAvailability } from '../downloads/service';
import { nextToWatch, partyKind } from './fiche';
import { ICON } from './icons';
import { inLater, inLib, laterButton, libButton, toggleLaterToast, toggleLibToast } from './library';
import { openTrailer, openVideo } from './modal';
import { hv } from './hover';
import { go } from './router';
import { removeVideoResume } from '../data/videoResume';
import { socialAvailable } from './socialButton';
import { openShareDialog } from './socialHooks';
import { openSources } from './sources-ui';
import { state } from './state';
import { getFavs } from './tv';
import { mark } from './watched';
import { ficheHash } from './ficheRoute';
import { tvEpisodeExtras } from './episodeTvItems';
import { esc } from './util';
import { fitColumns, hideLabels, nearestInMenu, sectionsHTML } from './ctxSections';
import { setOpenState } from './disclosure';
import { pushLayer } from './backStack';
import { t as tr } from '../i18n';
import { hideHoldRing, showHoldRing } from './holdRing';
import { setCtxProbe } from './ctxProbe';
import { placeBeside, tvFrame, tvHeading } from './ctxTv';

/** Boîte « Watch party » : chargée au premier usage (elle tire tout le pont du salon, inutile au démarrage). */
const openPartyDialog = (...a: Parameters<typeof import('./partylaunch').openPartyDialog>) => { void import('./partylaunch').then((m) => m.openPartyDialog(...a)); };

const LONG_PRESS_MS = 500;
/** Cible du menu : titre, émission, épisode, chaîne, personne ou fiche ouverte (champs selon `kind`). */
type Target = Json;
type CtxItem = { id: string; label: string; hint?: string; icon?: string; run: () => unknown; group?: string; on?: boolean };
/** Menu ouvert : élément du DOM et son état (ouvreur, bouton « … », voile, retour du téléphone). */
type CtxMenu = HTMLDivElement & {
  _opener?: Element | null; _more?: Element; _releaseBack?: () => void; _scrim?: HTMLElement; _at?: number; _x?: number; _y?: number;
};

const HINT_KEY = 'laststream.ctxHintSeen';

/** Téléchargement proposé dans le menu (ODY-238) : profil adulte et appareil compatible seulement. */
function canDownload() {
  try { return downloadsAllowed() && platformAvailability().ok; } catch (_) { return false; }
}

/** Astuce du premier usage : une seule fois par appareil, jamais bloquante si le stockage est refusé. */
function takeHint() {
  try {
    if (localStorage.getItem(HINT_KEY)) return false;
    localStorage.setItem(HINT_KEY, '1');
    return true;
  } catch (_) { return false; }
}
let pressTimer: ReturnType<typeof setTimeout> | undefined;
/** Point de l'appui long en cours : un doigt qui tremble de moins de PRESS_SLOP_PX ne l'annule pas. */
let pressX = 0;
let pressY = 0;
const PRESS_SLOP_PX = 10;

/** Autres modules (suivis, notes…) ajoutent leurs entrées : (cible) => [{ id, label, icon, run }]. */
const extrasOf = () => state.ctxExtras || [];

export function closeCtx(restoreFocus?: boolean) {
  const m: CtxMenu | null = state.ctxMenu;
  if (!m) return;
  const opener = m._opener;
  if (m._more) setOpenState(m._more, false);
  if (m._releaseBack) m._releaseBack();
  if (m._scrim) m._scrim.remove();
  m.remove();
  state.ctxMenu = null;
  if (restoreFocus && opener && opener.isConnected && (opener as HTMLElement).focus) (opener as HTMLElement).focus({ preventScroll: true });
}

const isTvUi = () => document.documentElement.dataset.device === 'tv';

// ---------- Cibles ----------
/** Clé d'un titre : `movie:<id>` ou `tv:<id>`. */
const TITLE_KEY = /^(movie|tv):\d+$/;

export function ctxTarget(el: unknown): Target | null {
  if (!(el instanceof Element) || el.closest('.ctxmenu, input, textarea, select, [contenteditable="true"]')) return null;
  const ep = el.closest<HTMLElement>('.ep[data-ep]');
  if (ep && state.model) {
    const [s, e] = (ep.dataset.ep as string).split(':').map(Number);
    return { kind: 'episode', el: ep, season: s, episode: e, model: state.model };
  }
  const hc = el.closest('#hovercard');
  if (hc && state.byKey.get(hv.key || '')) return { kind: 'title', el: hc, key: hv.key, inContinue: false };
  const ch = el.closest<HTMLElement>('[data-tvplay], .epg-row[data-chid]');
  if (ch) return { kind: 'channel', el: ch, id: ch.dataset.tvplay || ch.dataset.chid };
  const person = el.closest<HTMLElement>('[data-person]');
  if (person) return { kind: 'person', el: person, id: person.dataset.person };
  const t = el.closest<HTMLElement>('[data-tile], [data-open]');
  // Vidéo YouTube commencée dans « Reprendre la lecture » : menu court (reprendre, retirer), utile surtout à la télécommande.
  if (t && t.dataset.tile?.startsWith('yt:') && t.closest('#cont-slot')) {
    return { kind: 'video', el: t, key: t.dataset.tile, name: t.querySelector('.cont-name')?.textContent || '' };
  }
  if (t) {
    const key = t.dataset.tile || t.dataset.open;
    // Clé de titre (movie:/tv:) hors catalogue chargé : résolue à l'action (minimalItem).
    if (key && (state.byKey.get(key) || TITLE_KEY.test(key))) return { kind: 'title', el: t, key, inContinue: !!t.closest('#cont-slot') };
  }
  // Bannière de la mise en avant (et ses boutons), rangée à venir, émission : titre résolu même hors catalogue chargé.
  const slide = el.closest<HTMLElement>('[data-slide-key]');
  if (slide && slide.dataset.slideKey) return { kind: 'title', el: slide, key: slide.dataset.slideKey, inContinue: false };
  const soon = el.closest<HTMLElement>('[data-play-key]');
  if (soon && soon.dataset.playKey) return { kind: 'title', el: soon, key: soon.dataset.playKey, inContinue: false };
  const show = el.closest<HTMLElement>('[data-showopen]');
  if (show && /^\d+$/.test(show.dataset.showopen as string)) return { kind: 'show', el: show, key: 'tv:' + show.dataset.showopen, inContinue: false };
  // Affiche de fond et logo de la fiche ouverte.
  if (state.kind === 'fiche' && state.model && el.matches('.f-bg img, img.f-logo')) return { kind: 'fiche', el, model: state.model };
  return null;
}

setCtxProbe((el) => ctxTarget(el) !== null);

// ---------- Actions ----------
const resumeEntry = (key: string) => userStore.continueWatching().find((p) => p.key === key) || null;

export async function playTitle(rawKey: string | undefined, opener: Element | null, fromStart: boolean) {
  const key = rawKey as string;
  const it = state.byKey.get(key);
  const [type, id] = key.split(':');
  let season: number | null | undefined = null;
  let episode: number | null | undefined = null;
  if (type === 'tv') {
    const p = resumeEntry(key);
    if (p && p.season != null) {
      season = p.season;
      episode = p.episode;
    } else {
      try {
        await (userStore.loadWatched ? userStore.loadWatched(key) : null);
        const n = nextToWatch(await fetchFull(type, id));
        season = n ? n.s : 1;
        episode = n ? n.e : 1;
      } catch (_) { season = 1; episode = 1; }
    }
  }
  if (fromStart) {
    const p = resumeEntry(key);
    if (p) userStore.setProgress({ key: p.key, type: p.type, id: p.id, title: p.title, poster: p.poster, backdrop: p.backdrop, season: p.season, episode: p.episode, position: 0, duration: p.duration });
  }
  const name = it ? it.name : await fetchFull(type, id).then((m) => m.name, () => '');
  openSources({ type, id, name, season, episode, key }, opener);
}

/** Retire un titre de « Reprendre la lecture » (la progression est conservée), avec annulation possible. */
export async function removeFromContinue(key: string) {
  if (key.startsWith('yt:')) {
    // Vidéo YouTube : la position est oubliée (pas de liste masquée à part).
    removeVideoResume(key.slice(3));
    void import('./home').then((h) => h.renderContinue());
    toast(tr('Retiré de « Reprendre la lecture »'));
    return;
  }
  const ok = await userStore.hideContinue(key);
  if (!ok) { toast(tr('Impossible de retirer ce titre')); return; }
  const refresh = () => import('./home').then((h) => h.renderContinue());
  refresh();
  toast(tr('Retiré de « Reprendre la lecture »'), {
    ms: 5000,
    action: { label: tr('Annuler'), run: async () => { await userStore.showContinue(key); refresh(); } },
  });
}

/** Raison lisible d'un échec (ni URL, ni jeton, ni valeur de réglage). */
export function reasonOf(err: unknown) {
  if (err instanceof LastAddonError) {
    if (err.kind === 'network') return tr('lastAddon est injoignable (réseau)');
    if (err.kind === 'not_configured') return tr('lastAddon n’est pas configuré');
    if (err.kind === 'http') return err.status === 429 ? tr('trop de requêtes, réessaie dans un instant') : tr('lastAddon a répondu HTTP {status}', { status: err.status }) + (err.code ? ' (' + err.code + ')' : '');
    return tr('réponse lastAddon illisible');
  }
  if (err instanceof UserApiError) {
    if (err.code === 'network') return tr('serveur injoignable (réseau)');
    if (err.status === 429) return tr('trop de requêtes, réessaie dans un instant');
    if (err.code === 'pin_required') return tr('code du profil requis');
    if (err.code === 'unauthorized') return tr('session expirée, reconnecte-toi');
    return tr('serveur : {code} (HTTP {status})', { code: err.code, status: err.status });
  }
  return (err as Error | null)?.message || tr('erreur inconnue');
}

async function toggleSeriesWatched(key: string) {
  const [type, id] = key.split(':');
  const on = !userStore.watchedTitle(key);
  toast(on ? tr('Marquage de la série…') : tr('Série marquée comme non vue…'));
  try {
    const m = await fetchFull(type, id);
    const { markSeries } = await import('./watched');
    await markSeries(m, on);
  } catch (err) {
    console.error('[laststream] série ' + key + ' : ' + (on ? 'marquage' : 'retrait') + ' impossible', err);
    toastError(tr('Impossible de marquer la série : {err}', { err: reasonOf(err) }), err, 'vus');
  }
}

// ---------- Verrou des actions du menu (ODY-257) ----------
/** Bascules (bibliothèque, vu, favori, masquer) : un second choix dans le délai de redéclenchement ne les annule pas. */
const LOCKED_ITEMS = new Set(['lib', 'seen', 'upto', 'fav', 'hide', 'remove']);
/** Une clé par cible et par action : l'action tourne une fois à la fois, même si le menu est rouvert aussitôt. */
export const ctxLockKey = (t: Target, id: string) => 'ctx:' + t.kind + ':' + (t.key || (t.model && t.model.key) || t.id || '') + (t.season != null ? ':' + t.season + ':' + t.episode : '') + ':' + id;

// ---------- Titres hors catalogue chargé ----------
/** Titre dont la clé n'est pas dans state.byKey (émission, rangée à venir, mise en avant hors liste) : nom et affiche viennent de la fiche, à l'action. */
function minimalItem(key: string) {
  const [type, id] = key.split(':');
  return { key, type, id: Number(id), name: '', posterPath: null };
}
const itemOf = (t: Target): Json => state.byKey.get(t.key) || minimalItem(t.key);

/** Nom et affiche : ceux du catalogue, ou ceux de la fiche chargée à la demande (mise en cache). */
async function named(it: Json) {
  if (it.name) return it;
  const m = await fetchFull(it.type, it.id);
  return { ...it, name: m.name, posterPath: m.posterPath };
}
/** Lance `fn` avec nom et affiche : tout de suite quand le catalogue les connaît (action synchrone), sinon après la fiche. */
const withNamed = (it: Json, fn: (x: Json) => unknown) => (it.name ? fn(it) : named(it).then(fn));

const shareMedia = (m: Json) => ({ type: m.type === 'tv' ? 'series' : 'movie', tmdbId: Number(m.id), title: m.name, poster: m.posterPath || undefined });

/** Suite de `v` : tout de suite quand la valeur est là (fiche ouverte), sinon après son chargement. */
const whenLoaded = (v: unknown, fn: (x: Json) => unknown) => (v && typeof (v as Promise<Json>).then === 'function' ? (v as Promise<Json>).then(fn) : fn(v));

/** Watch party : refusée pour un titre pas encore sorti ou au cinéma, comme le bouton de la fiche. `key` : titre du menu d'une affiche
 * ou d'une émission (sans fiche ouverte) ; sa série est « vue » chargée avant la fenêtre, sans quoi l'épisode proposé serait le premier. */
function partyFor(el: Element, m: Json, key: string | null = null) {
  if (isFuture(m.releaseFR) || m.cinemaSince) { toast(tr('Watch party indisponible pour ce titre')); return; }
  const seen = key && key.startsWith('tv:') && userStore.loadWatched ? Promise.resolve(userStore.loadWatched(key)).catch(() => undefined) : null;
  whenLoaded(seen, () => openPartyDialog(el, m));
}

/** « Partager » (compte connecté, profil adulte) et « Proposer une watch party » (compte connecté). `load()` rend la fiche complète, ou une promesse de celle-ci ; l'action reste synchrone quand la fiche est déjà là. */
function socialItems(el: Element, load: () => unknown, key: string | null = null) {
  const items: CtxItem[] = [];
  if (socialAvailable()) items.push({ id: 'share', label: tr('Partager'), icon: ICON.share, run: () => whenLoaded(load(), (m) => openShareDialog({ media: shareMedia(m) })) });
  if (isServerMode()) items.push({ id: 'party', label: tr('Proposer une watch party'), icon: ICON.users, run: () => whenLoaded(load(), (m) => partyFor(el, m, key)) });
  return items;
}

function titleItems(t: Target) {
  const it = itemOf(t);
  const [type, id] = t.key.split(':');
  const resume = resumeEntry(t.key);
  const items: CtxItem[] = [];
  if (!it.cinema) items.push({ id: 'play', label: resume || (type === 'tv' && userStore.watchedEpisodes(t.key).length) ? tr('Reprendre') : tr('Lecture'), icon: ICON.play, run: () => playTitle(t.key, t.el, false) });
  items.push({ id: 'info', label: tr('Plus d’infos'), icon: ICON.info, run: () => go('#/' + type + '/' + id, t.el) });
  items.push({
    id: 'trailer', label: tr('Bande-annonce'), icon: ICON.film,
    run: async () => { const x = await named(it); const d = await getDetail(x); if (d && d.trailer) openTrailer(x, t.el); else toast(tr('Pas de bande-annonce pour ce titre')); },
  });
  const wl = laterButton(inLater(t.key));
  items.push({
    id: 'later', label: wl.label, icon: wl.icon, on: inLater(t.key),
    run: () => withNamed(it, (x) => toggleLaterToast({ type, id: x.id, name: x.name, posterPath: x.posterPath })),
  });
  const lb = libButton(inLib(t.key));
  items.push({
    id: 'lib', label: lb.label, icon: lb.icon, on: inLib(t.key),
    run: () => withNamed(it, (x) => toggleLibToast({ type, id: x.id, name: x.name, posterPath: x.posterPath })),
  });
  if (type === 'movie' && !it.cinema && canDownload()) {
    items.push({ id: 'download', label: tr('Télécharger'), icon: ICON.download, run: () => startDownload({ key: t.key, type: 'movie', id: String(id), name: it.name }, t.el) });
  }
  socialItems(t.el, () => fetchFull(type, id), t.key).forEach((x) => items.push(x));
  extrasOf().forEach((fn) => fn(t).forEach((x) => items.push(x)));
  if (type === 'movie') {
    const seen = userStore.isWatched(t.key);
    items.push({ id: 'seen', label: seen ? tr('Marquer comme non vu') : tr('Marquer comme vu'), icon: ICON.check, on: seen, run: () => mark(t.key, null, !seen) });
  } else {
    const any = !!userStore.watchedTitle(t.key);
    items.push({ id: 'seen', label: any ? tr('Marquer la série comme non vue') : tr('Marquer la série comme vue'), icon: ICON.check, on: any, run: () => toggleSeriesWatched(t.key) });
  }
  if (!isKidProfile()) { // profil enfant : pas de « Ne plus proposer » (accueil déjà filtré)
    const hidden = isHiddenKey(t.key);
    items.push({ id: 'hide', ...hideLabels(hidden), icon: ICON.close, run: async () => { const x = await named(it); return toggleHidden(t.key, x.name, x.posterPath); } });
  }
  if (t.inContinue || resume) {
    items.push({ id: 'restart', label: tr('Recommencer depuis le début'), icon: ICON.back, run: () => playTitle(t.key, t.el, true) });
    items.push({ id: 'remove', label: tr('Retirer de « Reprendre la lecture »'), icon: ICON.close, run: () => removeFromContinue(t.key) });
  }
  return items;
}

/** Émission (guide, « Émissions ») : « Plus d’infos » vers sa page, partage et watch party, suivre et noter. Pas de « vu » ni de bibliothèque : une émission n’est pas une série du catalogue. */
function showItems(t: Target) {
  const id = t.key.split(':')[1];
  const items: CtxItem[] = [{ id: 'info', label: tr('Plus d’infos'), icon: ICON.info, run: () => go('#/emission/' + id, t.el) }];
  socialItems(t.el, () => fetchFull('tv', id), t.key).forEach((x) => items.push(x));
  extrasOf().forEach((fn) => fn(t).forEach((x) => items.push(x)));
  return items;
}

/** Copie l'adresse de la fiche ouverte sur cet épisode (web, page servie par lastAddon, sinon le serveur Laststream). */
async function copyEpisodeLink(m: Json, season: number, episode: number) {
  const url = shareBase() + '/' + ficheHash('tv', m.id, { season, episode });
  try {
    await navigator.clipboard.writeText(url);
    toast(tr('Lien copié'));
  } catch {
    toast(tr('Copie impossible : {url}', { url }), { ms: 8000 });
  }
}

function episodeItems(t: Target): CtxItem[] {
  const m = t.model;
  const seen = userStore.isWatched(m.key, t.season, t.episode);
  const dl = canDownload()
    ? [{ id: 'download', label: tr('Télécharger'), icon: ICON.download, run: () => startDownload({ key: m.key, type: 'tv', id: String(m.id), name: m.name, season: t.season, episode: t.episode }, t.el) }]
    : [];
  return [
    { id: 'play', label: tr('Lire'), icon: ICON.play, run: () => openSources({ type: 'tv', id: String(m.id), name: m.name, season: t.season, episode: t.episode, key: m.key }, t.el) },
    ...dl,
    { id: 'seen', label: seen ? tr('Marquer comme non vu') : tr('Marquer comme vu'), icon: ICON.check, on: seen, run: () => mark(m.key, [{ season: t.season, episode: t.episode }], !seen) },
    { id: 'upto', label: tr('Vu jusqu’ici'), icon: ICON.check, run: () => { const b = t.el.querySelector('[data-upto]'); if (b) b.click(); } },
    // Résumé flouté (zéro spoiler) : en TV, le bouton « Révéler » de la carte est masqué, le menu le remplace.
    ...(t.el.querySelector('[data-reveal]') ? [{ id: 'reveal', label: tr('Révéler'), icon: ICON.info, run: () => t.el.querySelector('[data-reveal]')?.click() }] : []),
    // Copier un lien n'a pas de sens sur une TV.
    ...(isTvUi() ? tvEpisodeExtras(t) : [{ id: 'copy', label: tr('Copier le lien'), icon: ICON.link, run: () => copyEpisodeLink(m, t.season, t.episode) }]),
  ];
}

function channelItems(t: Target): CtxItem[] {
  const fav = getFavs().includes(t.id);
  return [
    { id: 'watch', label: tr('Regarder'), icon: ICON.play, run: () => { const b = t.el.matches('[data-tvplay]') ? t.el : t.el.querySelector('[data-tvplay]'); if (b) b.click(); } },
    {
      id: 'fav', label: fav ? tr('Retirer des favoris') : tr('Ajouter aux favoris'), icon: fav ? ICON.starOn : ICON.star,
      run: () => { const b = document.querySelector<HTMLElement>('[data-tvfav="' + t.id.replace(/"/g, '\\"') + '"]'); if (b) b.click(); else toast(tr('Ouvre le guide TV pour gérer tes favoris')); },
    },
  ];
}

function personItems(t: Target) {
  const items: CtxItem[] = [{ id: 'person', label: tr('Voir la fiche'), icon: ICON.info, run: () => go('#/person/' + t.id, t.el) }];
  extrasOf().forEach((fn) => fn(t).forEach((x) => items.push(x)));
  return items;
}

/** Menu de la fiche (« … » et affiche) : bande-annonce, bibliothèque, vu (film), sources (au cinéma), « Partager », watch party, suivre,
 * « Ne plus proposer sur l'accueil » (ou « Proposer à nouveau » quand le titre est masqué). Profil enfant : pas de « Partager » ni de « Ne plus proposer ». */
function ficheItems(t: Target) {
  const m = t.model;
  if (!m) return [];
  const items: CtxItem[] = [];
  // Groupes séparés par un filet : le titre, son téléchargement, le social, l'accueil (LAST-500).
  if (m.trailer) items.push({ id: 'trailer', label: tr('Bande-annonce'), icon: ICON.film, run: () => openVideo(m.trailer, tr('Bande-annonce'), t.el, !!m.trailerVO) });
  const lb = libButton(inLib(m.key));
  items.push({ id: 'lib', label: lb.label, icon: lb.icon, run: () => toggleLibToast({ type: m.type, id: Number(m.id), name: m.name, posterPath: m.posterPath }) });
  if (m.type === 'movie') {
    const seen = userStore.isWatched(m.key);
    items.push({ id: 'seen', label: seen ? tr('Marquer comme non vu') : tr('Marquer comme vu'), icon: ICON.check, on: seen, run: () => mark(m.key, null, !seen) });
  }
  // Sur demande seulement : aucune vérification automatique des sources d'un film au cinéma.
  if (m.cinemaSince) items.push({ id: 'sources', label: tr('Voir les sources'), icon: ICON.list, run: () => openSources({ type: m.type, id: String(m.id), name: m.name, season: null, episode: null, key: m.key }, t.el) });
  // Adulte connecté, titre sorti : « Regarder avec… » (feuille chargée au clic, hors du premier chargement) à la place de la watch party simple.
  const withSheet = partyKind(m) === 'with';
  const social = socialItems(t.el, () => m).map((x) => (x.id !== 'party' || !withSheet ? x
    : { id: 'party', label: tr('Regarder avec…'), icon: ICON.users, run: () => import('./watchWith').then((w) => { if (!w.openWatchWith(t.el, m)) openPartyDialog(t.el); }, () => openPartyDialog(t.el)) }));
  extrasOf().forEach((fn) => fn(t).forEach((x) => items.push(x)));
  items.forEach((x) => { x.group = 'title'; });
  ficheDownloadMenuItems(m, m.seasons ? nextToWatch(m) : null, t.el).forEach((x) => items.push(x));
  social.forEach((x) => items.push({ ...x, group: 'social' }));
  if (!isKidProfile()) {
    const hidden = isHiddenKey(m.key);
    items.push({ id: 'hide', group: 'home', ...hideLabels(hidden), icon: ICON.close, run: () => toggleHidden(m.key, m.name, m.posterPath) });
  }
  return items;
}

function videoItems(t: Target): CtxItem[] {
  const key = t.key as string;
  return [
    { id: 'resume', label: tr('Reprendre'), icon: ICON.play, run: () => { location.hash = '#/video/yt/' + key.slice(3); } },
    { id: 'remove', label: tr('Retirer de « Reprendre la lecture »'), icon: ICON.close, run: () => removeFromContinue(key) },
  ];
}

export function ctxItems(t: Target): CtxItem[] {
  if (t.kind === 'fiche') return ficheItems(t);
  if (t.kind === 'title') return titleItems(t);
  if (t.kind === 'show') return showItems(t);
  if (t.kind === 'episode') return episodeItems(t);
  if (t.kind === 'channel') return channelItems(t);
  if (t.kind === 'video') return videoItems(t);
  return personItems(t);
}

// ---------- Rendu ----------
/** Tactile : l'appui long ouvre ce menu, et le navigateur envoie aussi « contextmenu » (dans un ordre ou dans l'autre) sur la même cible. */
const DUP_MS = 1000;
const DUP_PX = 24;

/** anchor : boîte de l'élément, quand le menu s'ouvre sans pointeur (OK maintenu en TV). */
export function openCtx(t: Target, x: number, y: number, anchor?: DOMRect) {
  const open: CtxMenu | null = state.ctxMenu;
  if (open && open._opener === t.el && Date.now() - open._at! < DUP_MS && Math.abs(open._x! - x) < DUP_PX && Math.abs(open._y! - y) < DUP_PX) return;
  closeCtx();
  const items = ctxItems(t);
  if (!items.length) return;
  const menu: CtxMenu = document.createElement('div');
  menu.className = 'ctxmenu glass';
  menu.setAttribute('role', 'menu');
  menu.dataset.kind = t.kind;
  if (t.key) menu.dataset.key = t.key;
  menu._at = Date.now();
  menu._x = x;
  menu._y = y;
  // Fiche sur téléphone : feuille basse avec le titre, sur un voile (LAST-500).
  const sheet = t.kind === 'fiche' && typeof window.matchMedia === 'function' && window.matchMedia('(max-width: 640px)').matches;
  const tvName = isTvUi() ? tvHeading(t) : '';
  menu.innerHTML = (sheet ? '<div class="ctx-sheet-h" aria-hidden="true"><span class="ctx-grip"></span><strong>' + esc(t.model.name || '') + '</strong></div>' : '') + // eslint-disable-line laststream/no-html-sink -- libellés passés par esc(), icônes fixes
    sectionsHTML(items);
  // Mode TV : ni clic droit ni « … » ; la légende des touches rappelle OK maintenu, le pied du menu dit comment fermer.
  if (isTvUi()) tvFrame(menu, tvName);
  else if ((t.kind === 'title' || t.kind === 'episode') && takeHint()) {
    menu.insertAdjacentHTML('beforeend', '<p class="ctx-hint" aria-hidden="true">' + tr('Astuce : clic droit, appui long ou « … » sur une affiche ouvre ce menu.') + '</p>'); // eslint-disable-line laststream/no-html-sink -- libellés passés par esc(), icônes fixes
  }
  menu._opener = t.el;
  if (sheet) {
    menu.classList.add('is-sheet');
    menu.setAttribute('aria-label', tr('Actions :') + ' ' + (t.model.name || ''));
    const scrim = document.createElement('div');
    scrim.className = 'ctx-scrim';
    scrim.setAttribute('aria-hidden', 'true');
    document.body.appendChild(scrim);
    menu._scrim = scrim;
  }
  document.body.appendChild(menu);
  if (!sheet) fitColumns(menu, isTvUi());
  state.ctxMenu = menu;
  menu._releaseBack = pushLayer(() => closeCtx(true)); // retour du téléphone : ferme le menu (LAST-499)
  if (!sheet && anchor) placeBeside(menu, anchor);
  else if (!sheet) {
    const w = menu.offsetWidth;
    const h = menu.offsetHeight;
    menu.style.left = Math.max(8, Math.min(x, window.innerWidth - w - 8)) + 'px';
    menu.style.top = Math.max(8, Math.min(y, window.innerHeight - h - 8)) + 'px';
  }
  const buttons = Array.from(menu.querySelectorAll('button'));
  menu.addEventListener('click', (e) => {
    const b = e.target instanceof Element && e.target.closest<HTMLElement>('[data-ctx]');
    if (!b) return;
    e.preventDefault();
    e.stopPropagation();
    const item = items.find((i) => i.id === b.dataset.ctx);
    closeCtx(false);
    if (item) Promise.resolve(runOnce(ctxLockKey(t, item.id), () => item.run(), { cooldown: LOCKED_ITEMS.has(item.id) ? TOGGLE_COOLDOWN_MS : 0 })).catch((err) => {
      console.error('[laststream] menu contextuel : « ' + item.id + ' » impossible', err);
      toast(tr('Action impossible : {err}', { err: reasonOf(err) }));
    });
  });
  menu.addEventListener('keydown', (e) => {
    const i = buttons.indexOf(document.activeElement as HTMLButtonElement);
    const near = menu.classList.contains('is-cols') && i >= 0 ? nearestInMenu(buttons, buttons[i], e.key) : null;
    if (near) near.focus();
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { if (!menu.classList.contains('is-cols')) return; }
    else if (e.key === 'ArrowDown') buttons[(i + 1) % buttons.length].focus();
    else if (e.key === 'ArrowUp') buttons[(i - 1 + buttons.length) % buttons.length].focus();
    else if (e.key === 'Home') buttons[0].focus();
    else if (e.key === 'End') buttons[buttons.length - 1].focus();
    else if (e.key === 'Tab') closeCtx(true);
    else return;
    e.preventDefault();
    e.stopPropagation();
  });
  buttons[0].focus();
}

const pointOf = (el: Element, e: MouseEvent | null) => {
  if (e && (e.clientX || e.clientY)) return [e.clientX, e.clientY];
  const r = el.getBoundingClientRect();
  return [r.left + Math.min(40, r.width / 2), r.top + Math.min(40, r.height / 2)];
};

/** Visuels de l'app (affiches, bannières, images) : jamais de menu natif dessus, même quand l'app n'a pas de menu pour eux.
 * Les cartes d'import Stremio (`data-expanded="true"`) ne sont pas des titres : menu natif. */
const VISUAL = 'img, picture, video, canvas, [data-media], .hero-slide, [data-tile], [data-open^="movie:"], [data-open^="tv:"], [data-play-key], [data-showopen]';
const FIELD = 'input, textarea, select, [contenteditable="true"]';
/** Carte du guide (`epg:…`) : pas de titre TMDB, donc pas de menu de l'app ; le menu natif reste disponible. */
const GUIDE_CARD = '[data-showopen^="epg:"]';

document.addEventListener('contextmenu', (e) => {
  const t = ctxTarget(e.target);
  if (!t) { // menu natif, sauf sur un visuel
    const el = e.target instanceof Element ? e.target : null;
    if (el && el.closest(VISUAL) && !el.closest(FIELD) && !el.closest(GUIDE_CARD)) e.preventDefault();
    return;
  }
  e.preventDefault();
  const [x, y] = pointOf(t.el, e);
  // Sans pointeur en TV (OK maintenu, ui/tvHold.ts) : à côté de l'élément choisi.
  const beside = isTvUi() && !e.clientX && !e.clientY;
  openCtx(t, x, y, beside ? (e.target instanceof Element ? e.target : t.el).getBoundingClientRect() : undefined);
});

// Capture : « … » et « × » des tuiles passent avant l'ouverture de la fiche.
document.addEventListener('click', (e) => {
  const el = e.target instanceof Element ? e.target : null;
  if (!el) return;
  const more = el.closest('.t-more');
  if (more) {
    e.preventDefault();
    e.stopPropagation();
    const t = ctxTarget(more.closest('[data-tile]'));
    if (!t) return;
    // Second appui sur « … » : referme le menu qu'il a ouvert (sans quoi la capture le rouvrirait aussitôt).
    if (state.ctxMenu && state.ctxMenu._more === more) { closeCtx(true); return; }
    const r = more.getBoundingClientRect();
    openCtx(t, r.left, r.bottom + 4);
    if (state.ctxMenu) { state.ctxMenu._more = more; setOpenState(more, true); }
    return;
  }
  const fm = el.closest('[data-fiche-more]');
  if (fm) {
    e.preventDefault();
    e.stopPropagation();
    // Second appui sur « … » : referme le menu qu'il a ouvert (ODY-217).
    if (state.ctxMenu && state.ctxMenu._more === fm) { closeCtx(true); return; }
    if (!state.model) return;
    const r = fm.getBoundingClientRect();
    openCtx({ kind: 'fiche', el: fm, model: state.model }, r.left, r.bottom + 6);
    if (state.ctxMenu) { state.ctxMenu._more = fm; setOpenState(fm, true); }
    return;
  }
  const rm = el.closest<HTMLElement>('[data-continue-remove]');
  if (rm) {
    e.preventDefault();
    e.stopPropagation();
    removeFromContinue(rm.dataset.continueRemove as string);
    return;
  }
  if (state.ctxMenu && !el.closest('.ctxmenu')) closeCtx(false);
}, true);

/** Annule l'appui long en cours (« Ma liste » : l'appui long sert à déplacer une affiche, le menu s'ouvre au relâcher). */
export function cancelLongPress() {
  clearTimeout(pressTimer);
  hideHoldRing();
}

// Appui long (tactile / stylet).
document.addEventListener('pointerdown', (e) => {
  clearTimeout(pressTimer);
  if (e.pointerType === 'mouse' || !(e.target instanceof Element)) return;
  const t = ctxTarget(e.target);
  if (!t) return;
  const x = e.clientX;
  const y = e.clientY;
  pressX = x;
  pressY = y;
  showHoldRing(t.el, LONG_PRESS_MS); // le contour se remplit sous le doigt, comme OK maintenu en TV
  pressTimer = setTimeout(() => {
    hideHoldRing();
    state.suppressClick = true;
    setTimeout(() => { state.suppressClick = false; }, 400);
    openCtx(t, x, y);
  }, LONG_PRESS_MS);
});
['pointerup', 'pointercancel', 'pointermove'].forEach((ev) => document.addEventListener(ev, (e: Event) => {
  const p = e as PointerEvent;
  if (ev === 'pointermove' && (p.pointerType === 'mouse' || Math.hypot(p.clientX - pressX, p.clientY - pressY) < PRESS_SLOP_PX)) return;
  clearTimeout(pressTimer);
  hideHoldRing();
}));

// Fermeture : défilement, redimensionnement, changement de page.
window.addEventListener('scroll', () => closeCtx(false), { passive: true });
window.addEventListener('resize', () => closeCtx(false));
window.addEventListener('hashchange', () => closeCtx(false));
