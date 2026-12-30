import type { DownloadItem, DownloadState } from './types';
import { t } from '../i18n';

export const TRANSITIONS: Record<DownloadState, readonly DownloadState[]> = {
  pending: ['running', 'paused'],
  running: ['paused', 'done', 'error', 'pending'],
  paused: ['pending'],
  error: ['pending'],
  done: [],
};

export class InvalidTransitionError extends Error {
  constructor(readonly from: DownloadState, readonly to: DownloadState) {
    super(`${t('transition interdite : {from} →', { from })} ${to}`);
    this.name = 'InvalidTransitionError';
  }
}

export function canTransition(from: DownloadState, to: DownloadState): boolean {
  return TRANSITIONS[from].includes(to);
}

export function transition(
  item: DownloadItem,
  to: DownloadState,
  patch: Partial<DownloadItem> = {},
  now?: number,
): DownloadItem {
  if (!canTransition(item.state, to)) throw new InvalidTransitionError(item.state, to);
  const next: DownloadItem = { ...item, ...patch, state: to, updatedAt: now ?? Date.now() };
  if (patch.error === undefined) delete next.error;
  return next;
}
