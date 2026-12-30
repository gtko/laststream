import { platformAvailability, subscribeDownloads } from '../downloads/service';
import type { DownloadItem } from '../downloads/types';
import { activeCount, downloadsAllowed, paintDlBadges } from './downloadBtn';

let started = false;
let shown: number | null = null;

const available = () => {
  try { return platformAvailability().ok; } catch (_) { return false; }
};

function onItems(items: readonly DownloadItem[]) {
  const n = activeCount(items);
  if (n === shown) return;
  shown = n;
  paintDlBadges(items);
}

export function startDlBadgeWatch() {
  if (started || !downloadsAllowed() || !available()) return;
  started = true;
  subscribeDownloads(onItems);
}
