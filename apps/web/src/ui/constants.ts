import { N_, t } from '../i18n';
import { imgSize, isLite } from './perf';

export const isTvLite = (): boolean => typeof document !== 'undefined' && !!document.documentElement.dataset.tvLite;

function tvLiteImageSize(size: string): string {
  if (!isTvLite()) return size;
  if (size === 'original') return 'w1280';
  if (size === 'w780') return 'w500';
  return size;
}

export function tvLiteBlurSrc(url: string): string {
  if (!url || !isTvLite()) return url;
  return url.replace(/(\/t\/p\/)(?:w\d+|original)\//, '$1w92/');
}

const capOriginal = (size: string): string => (size === 'original' ? 'w1280' : size);
export const IMG = (size: string, p: string | null | undefined) => (p ? (/^https?:\/\//.test(p) ? p : 'https://image.tmdb.org/t/p/' + (isTvLite() ? tvLiteImageSize(capOriginal(size)) : imgSize(capOriginal(size))) + p) : '');
export const YT_ORIGIN = 'https://www.youtube-nocookie.com';
export const DWELL_MS = 4000;
export const FICHE_IDLE_MS = 3000;
export const REDUCE = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
export const STILL = new URLSearchParams(location.search).has('still');
export const dataSaver = (): boolean => {
  const c = (navigator as Navigator & { connection?: { saveData?: boolean; effectiveType?: string } }).connection;
  return !!(c && (c.saveData || /2g/.test(c.effectiveType || '')));
};
export const ambientOn = () => {
  try {
    const v = localStorage.getItem('laststream.ambient');
    if (v === '0') return false;
    if (v === null && isLite() && !document.documentElement.dataset.tvLite) return false;
  } catch (_) {}
  return !dataSaver();
};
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
