const ROWS = ['.lp-eps-bar', '.lp-eps-seasons'];

export function episodeRows(panel: ParentNode): HTMLElement[][] {
  const rows: HTMLElement[][] = [];
  for (const sel of ROWS) {
    const box = panel.querySelector(sel);
    const items = box ? Array.from(box.querySelectorAll<HTMLElement>('button:not([disabled])')) : [];
    if (items.length) rows.push(items);
  }
  panel.querySelectorAll<HTMLElement>('.lp-eps .lp-ep:not([disabled])').forEach((b) => rows.push([b]));
  return rows;
}

export function defaultEpisodeTarget(panel: ParentNode): HTMLElement | null {
  return panel.querySelector<HTMLElement>('.lp-ep-row.is-on .lp-ep:not([disabled])')
    || panel.querySelector<HTMLElement>('.lp-eps .lp-ep:not([disabled])')
    || (episodeRows(panel)[0] || [])[0] || null;
}

const entryOf = (row: HTMLElement[]): HTMLElement | null => row.find((b) => b.classList.contains('is-on')) || row[0] || null;

function show(el: HTMLElement): void {
  el.focus({ preventScroll: true });
  if (typeof el.scrollIntoView === 'function') el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
}

export function nextEpisodeTarget(rows: HTMLElement[][], cur: HTMLElement | null, key: string): HTMLElement | null {
  const r = cur ? rows.findIndex((row) => row.includes(cur)) : -1;
  const row = rows[r];
  if (!row) return null;
  const c = row.indexOf(cur as HTMLElement);
  if (key === 'ArrowLeft' || key === 'ArrowRight') return row[c + (key === 'ArrowLeft' ? -1 : 1)] || null;
  const to = rows[r + (key === 'ArrowUp' ? -1 : 1)];
  return to ? entryOf(to) : null;
}

export function tvEpisodesKey(panel: HTMLElement, key: string): boolean {
  if (!/^Arrow(Up|Down|Left|Right)$/.test(key)) return false;
  const active = document.activeElement instanceof HTMLElement && panel.contains(document.activeElement) ? document.activeElement : null;
  const rows = episodeRows(panel);
  const inRows = !!active && rows.some((row) => row.includes(active));
  const next = inRows ? nextEpisodeTarget(rows, active, key) : defaultEpisodeTarget(panel);
  if (next) show(next);
  return true;
}
