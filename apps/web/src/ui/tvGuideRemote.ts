import { t } from '../i18n';
import { onFocusSettle } from './focusSettle';

const isTv = (): boolean => document.documentElement.dataset.device === 'tv';
const GUIDE_SETTLE_MS = 200;

export const TINY_CELL_PX = 48;

export function cellFlags(stop: number, widthPx: number, now: number): string {
  return (stop <= now ? ' data-past' : '') + (widthPx < TINY_CELL_PX ? ' data-tiny' : '');
}

export function guideHint(): string {
  return isTv()
    ? t('Choisis un programme : OK lance la chaîne, OK maintenu pour les favoris.')
    : t('Sélectionne un programme pour voir le détail. Entrée lance la chaîne.');
}

export function watchGuideFocus(root: HTMLElement, show: (chId: string, start: string) => void): () => void {
  return onFocusSettle((el) => {
    if (!isTv() || !root.contains(el)) return;
    const cell = el.closest<HTMLElement>('[data-tvprog]');
    if (!cell) return;
    const [chId = '', start = ''] = (cell.dataset.tvprog || '').split('|');
    show(chId, start);
  }, GUIDE_SETTLE_MS);
}
