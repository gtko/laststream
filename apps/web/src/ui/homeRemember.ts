import { MEMORY_CARDS, writeMemory, type GhostCard, type GhostRow, type HomeMemory } from '../data/homeMemory';
import { REAL } from './homeGhost';

const VOLATILE = new Set(['live', 'tonight', 'chan', 'social']);
const NAME = '.card-title, .t-title, .ct-name, .gt-title, .tn-title, .lt-title, .hsc-t';

function readCard(el: HTMLElement): GhostCard {
  const key = /^(movie|tv):(\d+)$/.exec(el.dataset.open ?? '');
  const href = key ? '#/' + key[1] + '/' + key[2] : el.getAttribute('href') ?? '';
  const img = el.querySelector('img');
  const src = img?.getAttribute('src') ?? img?.dataset.vsrc ?? '';
  const card: GhostCard = { n: (el.querySelector(NAME)?.textContent ?? el.getAttribute('aria-label') ?? '').trim() };
  if (href.startsWith('#/')) card.h = href;
  if (/^https?:/.test(src)) card.i = src;
  return card;
}

export function readRow(sec: HTMLElement): GhostRow {
  const h = sec.querySelector('.row-title')?.cloneNode(true) as HTMLElement | undefined;
  h?.querySelectorAll('a, button').forEach((n) => n.remove());
  const list = sec.querySelector('.row, .ch-row, .wk-track, [data-nav]');
  const cards = Array.from(list?.querySelectorAll<HTMLElement>('.wk-card') ?? []);
  const shown = (cards.length ? cards : Array.from(list?.children ?? []) as HTMLElement[]).slice(0, MEMORY_CARDS);
  const row: GhostRow = { id: sec.id, t: (h?.textContent ?? '').trim(), c: shown.map(readCard) };
  if (sec.offsetHeight) row.y = sec.offsetHeight;
  const first = shown[0];
  if (first?.offsetWidth && !first.matches('.card:not(.tile-land, .cont-card)')) {
    row.w = first.offsetWidth;
    row.m = (first.querySelector<HTMLElement>('.card-media') ?? first).offsetHeight;
  }
  return row;
}

export function rememberHome(memory: HomeMemory): void {
  const app = document.getElementById('app');
  const rows = app?.querySelector('#main .rows');
  if (!app || app.hidden || !rows || app.getAttribute('aria-busy') === 'true') return;
  const put = (id: string, secs: HTMLElement[]): void => {
    if (!secs.length) return;
    const rowsOf = secs.map(readRow);
    memory.rows[id] = VOLATILE.has(id) ? rowsOf.map((r) => ({ ...r, c: r.c.map(() => ({ n: '' })) })) : rowsOf;
    memory.off = memory.off.filter((x) => x !== id);
  };
  rows.querySelectorAll<HTMLElement>('.hb').forEach((hb) => {
    if (hb.dataset.hb && hb.dataset.hb !== 'reg') put(hb.dataset.hb, Array.from(hb.querySelectorAll<HTMLElement>(REAL)));
  });
  rows.querySelectorAll<HTMLElement>('#reg-slot > ' + REAL).forEach((sec) => put('reg/' + sec.id, [sec]));
  for (const id of ['cont', 'later', 'lib']) if (rows.querySelector('[data-hb="' + id + '"]') && !rows.querySelector('[data-hb="' + id + '"] section')) delete memory.rows[id];
  memory.vw = window.innerWidth;
  writeMemory(memory);
}
