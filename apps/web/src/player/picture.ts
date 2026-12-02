/* Image améliorée (LAST-1726) : profils d'image du lecteur et choix automatique selon le genre et l'année TMDB.
 *
 *  - « Anime ancien » : Anime4K (restauration des traits, agrandissement ×2) et debanding ;
 *  - « Film ancien » : débruitage doux, debanding, netteté adaptative et couleurs un peu ravivées ;
 *  - « Moderne » : image d'origine, sans traitement.
 *
 * Coque PC/Mac (mpv) : la page envoie `["picture", profil]`, la coque choisit elle-même les shaders (jamais un chemin
 * venu de la page). Navigateur : rendu WebGL2 chargé à la demande (`./picture/glPicture.ts`). Android (lecteur natif) et
 * TV LG : pas de traitement, trop lourd pour l'appareil.
 *
 * Le choix (« Auto » ou un profil) est mémorisé sur l'appareil (`laststream.player.picture`). */

import { t } from '../i18n';

export type PictureProfile = 'anime' | 'film' | 'modern';
export type PictureChoice = 'auto' | PictureProfile;

const PICTURE_KEY = 'laststream.player.picture';
const CHOICES: readonly PictureChoice[] = ['auto', 'anime', 'film', 'modern'];

/** Animation sortie avant cette année : définition d'époque (SD, 720p), là où Anime4K apporte le plus. */
const OLD_ANIMATION_BEFORE = 2010;
/** Film (prises de vue réelles) sorti avant cette année : grain, bruit de copie, couleurs passées. */
const OLD_FILM_BEFORE = 2000;

/** Genre TMDB « Animation ». */
const ANIMATION = 16;

export function pictureChoice(): PictureChoice {
  try {
    const v = globalThis.localStorage.getItem(PICTURE_KEY) as PictureChoice | null;
    return v && CHOICES.includes(v) ? v : 'auto';
  } catch (_) {
    return 'auto';
  }
}

export function storePictureChoice(choice: PictureChoice): void {
  try { globalThis.localStorage.setItem(PICTURE_KEY, choice); } catch (_) { /* ignoré */ }
}

/** Champs TMDB lus pour le choix automatique (fiche complète ou élément de catalogue). */
export interface PictureFacts {
  genreIds?: readonly number[];
  /** Année de sortie (« 1962 ») ou date ISO. */
  year?: string | number | null;
}

export interface AutoPicture {
  profile: PictureProfile;
  /** Pourquoi ce profil, pour le panneau (« Animation de 1998 »). Vide si on ne sait rien du titre. */
  reason: string;
}

const yearOf = (y: PictureFacts['year']): number => {
  const n = parseInt(String(y ?? '').slice(0, 4), 10);
  return Number.isFinite(n) && n > 1880 ? n : 0;
};

/** Profil choisi par « Auto » : animation ancienne → Anime ancien ; film ancien → Film ancien ; sinon (ou inconnu) Moderne. */
export function autoPicture(facts: PictureFacts | null | undefined): AutoPicture {
  const year = yearOf(facts?.year);
  if (!year) return { profile: 'modern', reason: '' };
  const animated = (facts?.genreIds ?? []).includes(ANIMATION);
  if (animated) {
    return year < OLD_ANIMATION_BEFORE
      ? { profile: 'anime', reason: t('animation de {year}', { year }) }
      : { profile: 'modern', reason: t('animation de {year}', { year }) };
  }
  return year < OLD_FILM_BEFORE
    ? { profile: 'film', reason: t('sorti en {year}', { year }) }
    : { profile: 'modern', reason: t('sorti en {year}', { year }) };
}

/** Profil appliqué : le choix de la personne, ou celui d'« Auto ». */
export const effectivePicture = (choice: PictureChoice, facts: PictureFacts | null | undefined): PictureProfile =>
  choice === 'auto' ? autoPicture(facts).profile : choice;

export const pictureLabel = (p: PictureProfile): string =>
  p === 'anime' ? t('Anime ancien') : p === 'film' ? t('Film ancien') : t('Moderne');

/** Valeur envoyée à la coque (mpv) : '' pour l'image d'origine. */
export const mpvPicture = (p: PictureProfile | null): string => (p === 'anime' || p === 'film' ? p : '');
