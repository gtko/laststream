import { t } from '../i18n';

export type PictureProfile = 'anime' | 'film' | 'modern';
export type PictureChoice = 'auto' | PictureProfile;

const PICTURE_KEY = 'laststream.player.picture';
const CHOICES: readonly PictureChoice[] = ['auto', 'anime', 'film', 'modern'];

const OLD_ANIMATION_BEFORE = 2010;
const OLD_FILM_BEFORE = 2000;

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
  try { globalThis.localStorage.setItem(PICTURE_KEY, choice); } catch (_) {}
}

export interface PictureFacts {
  genreIds?: readonly number[];
  year?: string | number | null;
}

export interface AutoPicture {
  profile: PictureProfile;
  reason: string;
}

const yearOf = (y: PictureFacts['year']): number => {
  const n = parseInt(String(y ?? '').slice(0, 4), 10);
  return Number.isFinite(n) && n > 1880 ? n : 0;
};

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

export const effectivePicture = (choice: PictureChoice, facts: PictureFacts | null | undefined): PictureProfile =>
  choice === 'auto' ? autoPicture(facts).profile : choice;

export const pictureLabel = (p: PictureProfile): string =>
  p === 'anime' ? t('Anime ancien') : p === 'film' ? t('Film ancien') : t('Moderne');

export const mpvPicture = (p: PictureProfile | null): string => (p === 'anime' || p === 'film' ? p : '');
