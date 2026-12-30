import { getLayout, loadLayout, type CustomRow } from '../data/homeLayout';
import { fetchRowTitles, type RawTitle } from '../data/homeRowSources';
import { keepVisible } from '../data/homeFilters';
import { channelsOn } from '../data/flags';
import { filterAvailable } from './avail';
import { register, toItem } from './catalog';
import { row, section } from './fragments';
import { settleBlock } from './homeGhost';
import { mountRowMenus } from './homeRowMenu';
import { socialAvailable } from './socialButton';
import { observeTiles, posterCard } from './tiles';

export const MIN_TITLES = 3;
const AHEAD = '0px 0px 1400px 0px';

export interface CustomDeps {
  rerender: () => void;
  onScreen: () => boolean;
}

type Item = { key: string };

export async function prepareTitles(raw: RawTitle[]): Promise<Item[]> {
  const items = raw.map((r) => register(toItem(r, r.media_type)) as Item);
  return keepVisible(await filterAvailable(items) as never) as Item[];
}

export async function fillCustomRow(slot: HTMLElement, r: CustomRow): Promise<boolean> {
  const items = await prepareTitles(await fetchRowTitles(r.src));
  if (!slot.isConnected || items.length < MIN_TITLES) return false;
  // eslint-disable-next-line laststream/no-html-sink
  slot.innerHTML = section('hc-' + r.id, r.title, items, (l: Item[]) => row(l.map((it) => posterCard(it)).join('')));
  observeTiles(slot);
  return true;
}

function whenNear(el: Element, run: () => void): void {
  if (!('IntersectionObserver' in window)) { run(); return; }
  const io = new IntersectionObserver((entries) => {
    if (!entries.some((e) => e.isIntersecting)) return;
    io.disconnect();
    run();
  }, { rootMargin: AHEAD });
  io.observe(el);
}

let stopMenus: (() => void) | null = null;

export function mountHomeCustom(deps: CustomDeps): void {
  const rows = document.querySelector('#main .rows');
  if (!rows) return;
  const byId = new Map(getLayout().rows.map((r) => [r.id, r]));
  rows.querySelectorAll<HTMLElement>('.hc-slot[data-hc]').forEach((slot) => {
    const r = byId.get(slot.dataset.hc ?? '');
    if (r) whenNear(slot, () => { void fillCustomRow(slot, r).catch(() => false).finally(() => settleBlock(r.id)); });
  });
  stopMenus?.();
  stopMenus = mountRowMenus(rows, { rerender: deps.rerender, social: socialAvailable(), channels: channelsOn() });
  void loadLayout().then((changed) => { if (changed && deps.onScreen()) deps.rerender(); });
}
