import { t as tr } from '../i18n';

const MIC = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/></svg>';
const PHONE = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="6" y="2" width="12" height="20" rx="2.5"/><path d="M10 18h4"/></svg>';
const KEYS = 'abcdefghijklmnopqrstuvwxyz1234567890';
export const TV_QUERY_MAX = 100;
const TYPABLE = /^[\p{L}\p{N} '-]$/u;

export const isTvSearch = (): boolean => document.documentElement.dataset.device === 'tv';

export function applyTvKey(value: string, key: string): string {
  if (key === 'back') return value.slice(0, -1);
  if (key === 'clear') return '';
  if (key === 'space') return value && !value.endsWith(' ') ? value + ' ' : value;
  return (value + key).slice(0, TV_QUERY_MAX);
}

export function typedKey(e: KeyboardEvent): string | null {
  if (e.ctrlKey || e.metaKey || e.altKey) return null;
  if (e.key === 'Backspace') return 'back';
  if (e.key === ' ') return 'space';
  return TYPABLE.test(e.key) ? e.key.toLowerCase() : null;
}

const SUGG = '<div class="tvs-sugg" id="srch-sugg" role="group" aria-label="' + tr('Suggestions') + '" hidden></div>';

const key = (k: string, label: string, cls = '', aria = ''): string =>
  '<button type="button" class="tvs-key' + cls + '" data-tvs-key="' + k + '"' + (aria ? ' aria-label="' + aria + '"' : '') + '>' + label + '</button>';

function tvKeyboardHTML(field: string): string {
  return '<aside class="tvs-kb" aria-label="' + tr('Clavier') + '" data-tv-input-scope>' + field +
    '<button type="button" class="tvs-voice tvs-phone" data-tvs-phone>' + PHONE + '<span>' + tr('Taper sur mon téléphone') + '</span></button>' + SUGG +
    '<div class="tvs-keys" role="group" aria-label="' + tr('Lettres et chiffres') + '">' + Array.from(KEYS, (c) => key(c, c)).join('') +
    key('space', tr('Espace'), ' tvs-space') + key('back', '⌫', ' tvs-act', tr('Effacer la dernière lettre')) + key('clear', tr('Effacer'), ' tvs-clear tvs-act') + '</div>' +
    '<button type="button" class="tvs-voice" data-tvs-voice>' + MIC + '<span>' + tr('Dicter ou clavier de la TV') + '</span></button>' +
    '</aside>';
}

export const tvInputAttrs = (tv: boolean): string => (tv ? ' readonly tabindex="-1" data-tv-input-target maxlength="' + TV_QUERY_MAX + '"' : '');

const DESK_SIDE_MIN = '(min-width: 900px)';

export function sideLayout(): 'tv' | 'desk' | null {
  if (isTvSearch()) return 'tv';
  try { return matchMedia(DESK_SIDE_MIN).matches ? 'desk' : null; } catch (_) { return null; }
}

export const tvSearchHTML = (field: string, body: string, tv = true): string => '<div class="tvs">' +
  (tv ? tvKeyboardHTML(field) : '<aside class="tvs-kb tvs-desk" aria-label="' + tr('Recherche') + '">' + field + SUGG +
    '<p class="tvs-hint">' + tr('Un titre, une personnalité, une réplique, ou le film décrit avec tes mots.') + '</p><div id="srch-side-recent"></div></aside>') + body + '</div>';

function openSystemKeyboard(inp: HTMLInputElement): void {
  inp.readOnly = false;
  inp.focus();
  inp.click();
  inp.addEventListener('blur', () => { inp.readOnly = true; }, { once: true });
}

export function wireTvSearch(root: HTMLElement | null, active: () => boolean): void {
  if (!root) return;
  const field = (): HTMLInputElement | null => root.querySelector<HTMLInputElement>('#search-input');
  const type = (k: string): void => {
    const inp = field();
    if (!inp) return;
    inp.value = applyTvKey(inp.value, k);
    inp.dispatchEvent(new Event('input', { bubbles: true }));
  };
  root.addEventListener('click', (e) => {
    const t = e.target;
    if (!(t instanceof Element) || !active()) return;
    const btn = t.closest<HTMLElement>('[data-tvs-key]');
    if (btn) { type(btn.dataset.tvsKey ?? ''); return; }
    const inp = field();
    if (t.closest('[data-tvs-voice]') && inp) openSystemKeyboard(inp);
    const phone = t.closest<HTMLElement>('[data-tvs-phone]');
    if (phone && inp) void import('./tvInput').then((m) => m.openPhonePanel(inp, phone), () => {});
  });
  root.addEventListener('keydown', (e) => {
    const t = e.target;
    if (!active() || !isTvSearch() || !(t instanceof Element) || t.closest('input, textarea, select')) return;
    const k = typedKey(e);
    const inp = field();
    if (!k || !inp || (k === 'back' && !inp.value)) return;
    if (k === 'space' && t.matches('button')) return;
    e.preventDefault();
    e.stopPropagation();
    type(k);
  });
}

const SUGGEST_MAX = 5;
const fold = (v: string): string => v.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim();

function suggestionsFor(q: string, items: Array<{ name?: string; title?: string }>): string[] {
  const needle = fold(q);
  if (needle.length < 2) return [];
  const seen = new Set<string>([needle]);
  const scored: Array<{ v: string; rank: number }> = [];
  for (const it of items) {
    const v = String(it.name ?? it.title ?? '').trim();
    const f = fold(v);
    if (!v || seen.has(f)) continue;
    const rank = f.startsWith(needle) ? 0 : f.split(/[\s\-:'’.,]+/).some((w) => w.startsWith(needle)) ? 1 : -1;
    if (rank < 0) continue;
    seen.add(f);
    scored.push({ v, rank });
  }
  return scored.sort((a, b) => a.rank - b.rank).slice(0, SUGGEST_MAX).map((x) => x.v);
}

export function paintSuggest(root: ParentNode | null, q: string, items: Array<{ name?: string; title?: string }>): void {
  const slot = root?.querySelector<HTMLElement>('#srch-sugg');
  if (!slot) return;
  const had = slot.contains(document.activeElement);
  const list = suggestionsFor(q, items);
  slot.hidden = !list.length;
  slot.replaceChildren(...list.map((v) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'tvs-sug';
    b.dataset.recent = v;
    b.textContent = v;
    return b;
  }));
  if (had) (slot.querySelector<HTMLElement>('.tvs-sug') ?? root?.querySelector<HTMLElement>('[data-tvs-key]'))?.focus();
}
