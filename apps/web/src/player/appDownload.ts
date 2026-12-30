import { t } from '../i18n';
export type Os = 'windows' | 'android' | 'ios' | 'macos' | 'linux' | 'other';

export interface OsInput { userAgent?: string; platform?: string; maxTouchPoints?: number }

function isIOSAgent(i: OsInput): boolean {
  const ua = i.userAgent ?? '';
  return /iphone|ipad|ipod/i.test(ua) || (/mac/i.test(i.platform ?? ua) && (i.maxTouchPoints ?? 0) > 1);
}

export function detectOs(i: OsInput = {}): Os {
  const ua = i.userAgent ?? '';
  if (/android/i.test(ua)) return 'android';
  if (isIOSAgent(i)) return 'ios';
  if (/windows/i.test(ua) || /^win/i.test(i.platform ?? '')) return 'windows';
  if (/mac/i.test(ua) || /^mac/i.test(i.platform ?? '')) return 'macos';
  if (/linux|x11|cros/i.test(ua)) return 'linux';
  return 'other';
}

export function currentOs(): Os {
  const n = typeof navigator === 'undefined' ? null : navigator;
  return detectOs({ userAgent: n?.userAgent, platform: n?.platform, maxTouchPoints: n?.maxTouchPoints });
}

export function isIOS(): boolean {
  const n = typeof navigator === 'undefined' ? null : navigator;
  return isIOSAgent({ userAgent: n?.userAgent, platform: n?.platform, maxTouchPoints: n?.maxTouchPoints });
}

export const APP_DOWNLOAD_URL = 'https://laststream.app/';

export interface AppOffer { text: string; link: { label: string; href: string } | null }

export function appOffer(os: Os): AppOffer {
  switch (os) {
    case 'windows': return { text: t('Installe l’app Windows : elle lit tous les formats.'), link: { label: t('Télécharger l’app Windows'), href: APP_DOWNLOAD_URL } };
    case 'android': return { text: t('Installe l’app Android : elle lit tous les formats.'), link: { label: t('Télécharger l’app Android'), href: APP_DOWNLOAD_URL } };
    case 'ios': return { text: t('Sur iPhone et iPad, tous les navigateurs utilisent le moteur de Safari : aucun ne lit ce format. Lis ce titre en streaming, ou sur un ordinateur ou un téléphone Android.'), link: null };
    default: return { text: t('Il n’y a pas encore d’app pour ton système : ouvre Laststream dans Microsoft Edge sur Windows ou dans l’app Android.'), link: null };
  }
}
