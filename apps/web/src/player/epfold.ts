const MS = 150;
let openKey: string | null = null;
const timers = new WeakMap<HTMLElement, ReturnType<typeof setTimeout>>();

const epKey = (season: unknown, episode: unknown): string => season + ':' + episode;
export const isEpFolded = (season: number | string, episode: number | string): boolean => openKey !== null && openKey === epKey(season, episode);

const reduceMotion = () => !!globalThis.matchMedia && globalThis.matchMedia('(prefers-reduced-motion: reduce)').matches;

function endAnim(syn: HTMLElement): void {
  clearTimeout(timers.get(syn));
  syn.style.height = '';
}

function setRowFolded(row: Element, open: boolean): void {
  const syn = row.querySelector<HTMLElement>('.lp-ep-syn');
  const more = row.querySelector('.lp-ep-more');
  if (more) more.setAttribute('aria-expanded', open ? 'true' : 'false');
  if (!syn) { row.classList.toggle('is-open', open); return; }
  const from = syn.offsetHeight;
  endAnim(syn);
  row.classList.toggle('is-open', open);
  const to = syn.offsetHeight;
  if (from === to || reduceMotion()) return;
  syn.style.height = from + 'px';
  void syn.offsetHeight;
  syn.style.height = to + 'px';
  timers.set(syn, setTimeout(() => endAnim(syn), MS + 60));
}

export function bindEpisodeFold(panel: HTMLElement): void {
  panel.addEventListener('click', (e) => {
    const more = e.target instanceof Element ? e.target.closest<HTMLElement>('.lp-ep-more') : null;
    if (!more || !panel.contains(more)) return;
    const row = more.closest('.lp-ep-row');
    if (!row) return;
    const key = epKey(more.dataset.season, more.dataset.episode);
    const open = openKey !== key;
    const prev = panel.querySelector('.lp-ep-row.is-open');
    openKey = open ? key : null;
    if (prev && prev !== row) setRowFolded(prev, false);
    setRowFolded(row, open);
  });
}
