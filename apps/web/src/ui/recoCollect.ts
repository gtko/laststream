/* Récolte des signaux de l'algorithme de recommandation (voir data/recoApi.ts) : affiches vues au moins une seconde,
 * fiches ouvertes, ajouts à Ma liste et « À regarder plus tard », lectures (lancée, revue, arrêtée avec la part regardée,
 * finie), titres marqués vus. Les notes, « Ne plus proposer », le swipe et l'aperçu au survol sont notés là où ils ont lieu.
 * Compte connecté seulement : rien n'est noté sans profil serveur. */
import { onDataEvent, type DataEvent } from '../data/events';
import { flushReco, recoSignal, setRecoHooks, type RecoDevice, type RecoFeatures } from '../data/recoApi';
import { userStore } from '../data/userStore';
import { isTvDevice } from './device';
import { isFastScrolling } from './focusSettle';
import { state } from './state';

/** Temps d'affichage d'une affiche (à moitié visible au moins) avant de compter une impression. */
export const IMPRESSION_MS = 1000;

/** Endroit de l'app, tiré de l'adresse (#/search → search, #/movie/1 → fiche…). */
export function surfaceOf(hash: string): string {
  const h = hash.replace(/^#\/?/, '');
  if (h === '') return 'home';
  const first = (h.split(/[/?]/)[0] || '').toLowerCase();
  if (first === 'movie' || first === 'tv') return 'fiche';
  if (first === 'browse' && h.startsWith('browse/ai')) return 'home-ai';
  return /^[a-z][a-z0-9-]{0,31}$/.test(first) ? first : 'other';
}

/** Appareil : TV (télécommande), mobile (écran tactile étroit) ou bureau. */
export function deviceOf(): RecoDevice {
  if (isTvDevice()) return 'tv';
  const coarse = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
  return coarse && window.innerWidth < 900 ? 'mobile' : 'desktop';
}

/** Traits d'un titre connu de l'interface (genres TMDB, langue originale, année, pays d'origine). */
export function featuresOf(key: string): RecoFeatures | undefined {
  const it = state.byKey.get(key) as { genreIds?: number[]; originalLanguage?: string; year?: string; originCountry?: string[] } | undefined;
  if (!it) return undefined;
  const year = Number(it.year);
  return { g: it.genreIds || [], l: it.originalLanguage || '', y: Number.isFinite(year) ? year : undefined, c: it.originCountry || [] } as RecoFeatures;
}

/** Lectures en cours : part regardée par titre, et titres déjà comptés comme finis pendant cette visite. */
const playing = new Map<string, number>();
const finished = new Set<string>();

function onProgress(key: string): void {
  const p = userStore.getProgress(key);
  if (!playing.has(key)) recoSignal(userStore.isWatched(key) ? 'rewatch' : 'play', key, { surface: 'player' });
  const ratio = p && p.duration > 0 ? p.position / p.duration : 0;
  playing.set(key, ratio);
  if ((p?.finished || ratio >= 0.9) && !finished.has(key)) {
    finished.add(key);
    recoSignal('finish', key, { surface: 'player' });
  }
}

/** Lecteur fermé : chaque lecture non finie devient un arrêt avec la part regardée. */
function onPlayerClosed(): void {
  for (const [key, ratio] of playing) if (!finished.has(key)) recoSignal('stop', key, { value: ratio, surface: 'player' });
  playing.clear();
  void flushReco();
}

/** Titre marqué vu (à la main ou en fin de lecture) : compté une fois comme fini. */
function onWatched(key: string): void {
  if (!userStore.isWatched(key) || finished.has(key)) return;
  finished.add(key);
  recoSignal('finish', key);
}

/** Profil changé : les lectures en cours ne le suivent pas. */
function onProfile(): void {
  playing.clear();
  finished.clear();
  void flushReco();
}

/** Réactions aux changements portant sur un titre. */
const ON_TITLE: Partial<Record<DataEvent['kind'], (key: string) => void>> = {
  library: (key) => { if (userStore.inLibrary(key)) recoSignal('list', key); },
  later: (key) => { if (userStore.inLater(key)) recoSignal('later', key); },
  progress: onProgress,
  watched: onWatched,
};

/** Réaction aux changements de données (bibliothèque, liste, progression, vus, lecteur, profil). */
export function onRecoData(e: DataEvent): void {
  if (e.kind === 'player') onPlayerClosed();
  else if (e.kind === 'profile') onProfile();
  else if (e.key) ON_TITLE[e.kind]?.(e.key);
}

/** Affiches déjà comptées sur cette page (remis à zéro à chaque changement d'adresse). */
const seen = new Set<string>();
const timers = new Map<Element, ReturnType<typeof setTimeout>>();

function onIntersect(entries: IntersectionObserverEntry[]): void {
  for (const entry of entries) {
    const el = entry.target as HTMLElement;
    const key = el.dataset.tile || '';
    if (entry.isIntersecting && !seen.has(key) && !timers.has(el) && !isFastScrolling()) {
      timers.set(el, setTimeout(() => {
        timers.delete(el);
        if (!el.isConnected || seen.has(key)) return;
        seen.add(key);
        recoSignal('impression', key);
      }, IMPRESSION_MS));
    } else if (!entry.isIntersecting && timers.has(el)) {
      clearTimeout(timers.get(el));
      timers.delete(el);
    }
  }
}

let io: IntersectionObserver | null = null;
const watched = new WeakSet<Element>();

/** Suit les affiches présentes dans `root` (nouvelles seulement). */
export function watchTiles(root: ParentNode): void {
  if (!io) return;
  root.querySelectorAll('[data-tile]').forEach((el) => {
    if (watched.has(el)) return;
    watched.add(el);
    (io as IntersectionObserver).observe(el);
  });
}

/** Clic sur une affiche ou un lien de titre : fiche ouverte (depuis la recherche : signal de recherche). */
export function onRecoClick(e: Event): void {
  const el = e.target instanceof Element ? e.target.closest<HTMLElement>('[data-open]') : null;
  const key = el?.dataset.open || '';
  if (!key) return;
  recoSignal(surfaceOf(location.hash) === 'search' ? 'search' : 'open', key);
}

let started = false;

/** Démarre la récolte (une fois). */
export function startRecoCollect(): void {
  if (started) return;
  started = true;
  setRecoHooks({ features: featuresOf, device: deviceOf, surface: () => surfaceOf(location.hash) });
  onDataEvent(onRecoData);
  document.addEventListener('click', onRecoClick, true);
  window.addEventListener('hashchange', () => seen.clear());
  window.addEventListener('pagehide', () => { void flushReco(); });
  document.addEventListener('visibilitychange', () => { if (document.hidden) void flushReco(); });
  if (typeof IntersectionObserver !== 'function') return;
  io = new IntersectionObserver(onIntersect, { threshold: 0.5 });
  let raf = 0;
  const queued = new Set<ParentNode>();
  const flush = () => {
    raf = 0;
    const roots = Array.from(queued);
    queued.clear();
    for (const r of roots) {
      if (r instanceof HTMLElement && r.hasAttribute('data-tile') && !watched.has(r)) {
        watched.add(r);
        (io as IntersectionObserver).observe(r);
      }
      watchTiles(r);
    }
  };
  const mo = new MutationObserver((records) => {
    for (const rec of records) {
      for (const n of rec.addedNodes) {
        if (n instanceof HTMLElement && (n.hasAttribute('data-tile') || n.firstElementChild)) queued.add(n);
      }
    }
    if (queued.size && !raf) raf = requestAnimationFrame(flush);
  });
  const targets = [document.getElementById('app'), document.getElementById('detail')].filter((n): n is HTMLElement => !!n);
  if (targets.length) targets.forEach((n) => mo.observe(n, { childList: true, subtree: true }));
  else mo.observe(document.body, { childList: true, subtree: true });
  watchTiles(document);
}
