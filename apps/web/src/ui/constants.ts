/* Port du prototype (voir tools/port-prototype.mjs). */


import { N_, t } from '../i18n';
import { imgSize, isLite } from './perf';

/** Box Android TV à ressources modestes (posée par ui/device.ts sur <html data-tv-lite="1">). */
export const isTvLite = (): boolean => typeof document !== 'undefined' && !!document.documentElement.dataset.tvLite;

/** Plafond des tailles TMDB sur box Android TV (2 Go de RAM) : évite les bitmaps 4K (~33 Mo) et divise par 2,4 le décodage des vignettes paysage. */
function tvLiteImageSize(size: string): string {
  if (!isTvLite()) return size;
  if (size === 'original') return 'w1280';
  if (size === 'w780') return 'w500';
  return size;
}

/** Miniature TMDB 92 px sur box Android TV : l'agrandissement bilinéaire GPU remplace les passes filter: blur(22px..26px). */
export function tvLiteBlurSrc(url: string): string {
  if (!url || !isTvLite()) return url;
  return url.replace(/(\/t\/p\/)(?:w\d+|original)\//, '$1w92/');
}

/** Image TMDB : plafond box Android TV, sinon taille adaptée à l'écran et au mode économie (ui/perf.ts imgSize). */
/** Jamais l'image originale (jusqu'à 4K et plusieurs Mo) : w1280 au plus, puis plafond box TV ou mode économie. */
const capOriginal = (size: string): string => (size === 'original' ? 'w1280' : size);
export const IMG = (size: string, p: string | null | undefined) => (p ? (/^https?:\/\//.test(p) ? p : 'https://image.tmdb.org/t/p/' + (isTvLite() ? tvLiteImageSize(capOriginal(size)) : imgSize(capOriginal(size))) + p) : '');
export const YT_ORIGIN = 'https://www.youtube-nocookie.com'; // origine du lecteur YouTube (API IFrame) : cible de postMessage
export const DWELL_MS = 4000; // accueil : aperçu après 4 s sur la mise en avant
export const FICHE_IDLE_MS = 3000; // fiche : bande-annonce après 3 s
export const REDUCE = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
export const STILL = new URLSearchParams(location.search).has('still');
/** Économie de données demandée par l'appareil, ou réseau 2G : rien n'est chargé d'avance. */
export const dataSaver = (): boolean => {
  const c = (navigator as Navigator & { connection?: { saveData?: boolean; effectiveType?: string } }).connection;
  return !!(c && (c.saveData || /2g/.test(c.effectiveType || '')));
};
/** Bandes-annonces muettes en fond (fiche ; sur l'accueil TV voir peekVideoOn dans ui/device.ts) et économiseur de données. */
export const ambientOn = () => {
  try {
    const v = localStorage.getItem('laststream.ambient');
    if (v === '0') return false;
    // Mode économie (ui/perf.ts) : une vidéo derrière l'interface fait ramer un petit appareil ; coupé sauf réactivation.
    // Box Android TV : la fiche garde sa bande-annonce, l'accueil a son propre réglage (peekVideoOn, ui/device.ts).
    if (v === null && isLite() && !document.documentElement.dataset.tvLite) return false;
  } catch (_) { /* stockage indisponible */ }
  return !dataSaver();
};
/** Onglets : identifiants en français (voir tabHref), libellés traduits à l'affichage. */
export const TABS: [string, string, boolean][] = [
  [N_('Accueil'), 'home', true],
  [N_('Rechercher'), 'search', false],
  [N_('Bibliothèque'), 'list', false],
  [N_('Stats'), 'stats', false],
  [N_('Profil'), '', false],
];
export const EMPTY_DETAIL = {
  name: '', overview: '', tagline: '', logo: '', trailer: '', trailerVO: false, genres: [], minutes: 0, runtime: '',
  cert: '', ratings: {}, vote: '',
};
export const DAY_MS = 864e5;
export const GENRE_FR: Record<number, string> = {
  28: t('Action'), 12: t('Aventure'), 16: t('Animation'), 35: t('Comédie'), 80: t('Policier'), 99: t('Documentaire'), 18: t('Drame'), 10751: t('Famille'),
  14: t('Fantastique'), 36: t('Histoire'), 27: t('Horreur'), 10402: t('Musique'), 9648: t('Mystère'), 10749: t('Romance'), 878: t('Science-fiction'),
  10770: t('Téléfilm'), 53: t('Thriller'), 10752: t('Guerre'), 37: t('Western'), 10759: t('Action'), 10762: t('Enfants'), 10763: t('Actualités'),
  10764: t('Téléréalité'), 10765: t('Science-fiction'), 10766: t('Feuilleton'), 10767: t('Talk-show'), 10768: t('Guerre'),
};
