import { esc } from './util';
import { t as tr } from '../i18n';

const fold = (s: string): string => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

interface Hit { row: HTMLElement; cat: string; label: string; where: string }

const MAX_HITS = 8;

function findSettings(root: ParentNode, query: string): Hit[] {
  const words = fold(query).split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const inLabel: Hit[] = [];
  const inDesc: Hit[] = [];
  root.querySelectorAll<HTMLElement>('.set-panel').forEach((panel) => {
    const where = panel.querySelector('h2')?.textContent ?? '';
    panel.querySelectorAll<HTMLElement>('.set-row').forEach((row) => {
      const label = row.querySelector('.set-row-l')?.textContent ?? '';
      if (!label) return;
      const l = fold(label);
      const hit = { row, cat: panel.dataset.cat ?? '', label, where };
      if (words.every((w) => l.includes(w))) inLabel.push(hit);
      else if (words.every((w) => fold(row.textContent ?? '').includes(w))) inDesc.push(hit);
    });
  });
  return inLabel.concat(inDesc).slice(0, MAX_HITS);
}

export function bindSettingsSearch(root: HTMLElement, open: (cat: string, row: HTMLElement) => void): void {
  let hits: Hit[] = [];
  const box = () => root.querySelector<HTMLElement>('[data-set-results]');
  const render = (query: string) => {
    const out = box();
    const list = root.querySelector<HTMLElement>('.set-nav-list');
    if (!out || !list) return;
    hits = findSettings(root, query);
    const searching = !!query.trim();
    out.hidden = !searching;
    list.hidden = searching;
    // eslint-disable-next-line laststream/no-html-sink
    out.innerHTML = hits.length
      ? hits.map((h, i) => '<div data-nav><button type="button" class="set-find-o" data-set-hit="' + i + '"><span class="set-nav-t">' + esc(h.label) + '</span><span class="set-nav-s">' + esc(h.where) + '</span></button></div>').join('')
      : searching ? '<p class="set-find-0">' + esc(tr('Aucun réglage ne correspond.')) + '</p>' : '';
  };
  root.addEventListener('input', (e) => {
    if (e.target instanceof HTMLInputElement && e.target.matches('[data-set-find]')) render(e.target.value);
  });
  root.addEventListener('keydown', (e) => {
    if (!(e.target instanceof HTMLInputElement) || !e.target.matches('[data-set-find]')) return;
    if (e.key === 'Enter' && hits[0]) { e.preventDefault(); pick(0); } else if (e.key === 'Escape' && e.target.value) { e.preventDefault(); e.stopPropagation(); e.target.value = ''; render(''); }
  });
  const pick = (i: number) => {
    const h = hits[i];
    const input = root.querySelector<HTMLInputElement>('[data-set-find]');
    if (!h) return;
    if (input) input.value = '';
    render('');
    open(h.cat, h.row);
  };
  root.addEventListener('click', (e) => {
    const b = e.target instanceof Element ? e.target.closest<HTMLElement>('[data-set-hit]') : null;
    if (b) { e.preventDefault(); pick(Number(b.dataset.setHit)); }
  });
}
