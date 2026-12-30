import type { Availability } from './service';
import type { DownloadErrorCode, DownloadItem, SpaceInfo } from './types';
import { t } from '../i18n';

export type ButtonState = 'available' | 'pending' | 'running' | 'paused' | 'done' | 'error' | 'unavailable';

const UNITS = ['o', t('Ko'), t('Mo'), t('Go'), t('To')];

export function formatBytes(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return '0 o';
  let value = n;
  let unit = 0;
  while (value >= 1024 && unit < UNITS.length - 1) {
    value /= 1024;
    unit += 1;
  }
  if (unit === 0) return `${Math.round(value)} o`;
  if (value >= 1023.5 && unit < UNITS.length - 1) {
    value /= 1024;
    unit += 1;
  }
  const text = value >= 100
    ? String(Math.round(value))
    : (Math.round(value * 10) / 10).toFixed(1).replace(/\.0$/, '').replace('.', ',');
  return `${text} ${UNITS[unit]}`;
}

export function itemPercent(item: DownloadItem): number | null {
  if (item.state === 'done') return 100;
  if (!item.bytesTotal || item.bytesTotal <= 0) return null;
  return Math.min(100, Math.max(0, Math.floor((item.bytesDone / item.bytesTotal) * 100)));
}

export function gauge(s: SpaceInfo): { percent: number; label: string; usedLabel: string; level: 'ok' | 'warn' | 'full' } {
  const percent = s.ratio === null ? 0 : Math.min(100, Math.max(0, Math.round(s.ratio * 100)));
  const used = formatBytes(s.used);
  const limit = s.limit === null ? '' : formatBytes(s.limit);
  const label = s.limit === null ? t('{used} utilisés', { used }) : t('{used} sur {limit}', { used, limit });
  const usedLabel = s.limit === null ? label : t('{used} utilisés sur {limit}', { used, limit });
  const level = s.full ? 'full' : s.warn ? 'warn' : 'ok';
  return { percent, label, usedLabel, level };
}

const ERRORS: Record<DownloadErrorCode, string> = {
  link_expired: t('Le lien a expiré. Le téléchargement reprendra avec un lien neuf.'),
  resolve_failed: t('Impossible d’obtenir le fichier pour le moment.'),
  account: t('Ton compte débrideur est indisponible. Vérifie-le dans les réglages.'),
  content: t('Ce flux ne peut pas être téléchargé.'),
  network: t('Connexion interrompue. Le téléchargement reprendra quand le réseau reviendra.'),
  range_mismatch: t('Le fichier a changé pendant le téléchargement. Relance-le.'),
  quota_exceeded: t('Limite d’espace atteinte. Augmente la limite ou supprime des téléchargements.'),
  store_full: t('Le stockage de l’appareil est plein.'),
  store_failed: t('Impossible d’écrire le fichier sur l’appareil.'),
  store_denied: t('Windows refuse l’écriture du fichier (antivirus, droits ou fichier ouvert ailleurs). Autorise le dossier de téléchargement dans ton antivirus, puis réessaie.'),
  store_folder: t('Le dossier de téléchargement est introuvable ou protégé en écriture. Vérifie qu’il existe et qu’il est accessible, puis réessaie.'),
  store_timeout: t('Le disque n’a pas répondu à temps (disque lent ou antivirus). Réessaie : le téléchargement reprend là où il s’est arrêté.'),
  cancelled: t('Téléchargement annulé.'),
};

export function errorMessage(code: DownloadErrorCode): string {
  return ERRORS[code] ?? t('Le téléchargement a échoué.');
}

export function buttonState(item: DownloadItem | undefined, avail: Availability): { state: ButtonState; label: string; percent: number | null; reason?: string } {
  if (!avail.ok) return { state: 'unavailable', label: t('Indisponible'), percent: null, reason: avail.reason };
  if (!item) return { state: 'available', label: t('Télécharger'), percent: null };
  const percent = itemPercent(item);
  const reason = item.error ? errorMessage(item.error.code) : undefined;
  switch (item.state) {
    case 'pending':
      return { state: 'pending', label: t('En attente'), percent };
    case 'running':
      return { state: 'running', label: percent === null ? t('Téléchargement…') : `${t('Téléchargement {percent} %', { percent })}`, percent };
    case 'paused':
      return { state: 'paused', label: t('En pause'), percent, ...(reason ? { reason } : {}) };
    case 'done':
      return { state: 'done', label: t('Téléchargé'), percent: 100 };
    case 'error':
      return { state: 'error', label: t('Échec'), percent, reason: reason ?? errorMessage('resolve_failed') };
  }
}

export function itemSubtitle(item: DownloadItem): string {
  const episode = item.season !== undefined && item.episode !== undefined ? `S${item.season} É${item.episode}` : '';
  let size = '';
  if (item.bytesTotal) size = `${formatBytes(item.bytesDone)} sur ${formatBytes(item.bytesTotal)}`;
  else if (item.bytesDone > 0) size = formatBytes(item.bytesDone);
  else if (item.estimatedSize) size = `environ ${formatBytes(item.estimatedSize)}`;
  return [episode, size].filter((part) => part !== '').join(' · ');
}
