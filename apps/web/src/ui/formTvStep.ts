import { toDateInput } from '../data/eveningForm';
import { intlLocale, t } from '../i18n';
import '../styles/evenings.css';

type Field = HTMLInputElement | HTMLSelectElement;

const DAY = 24 * 3600 * 1000;
const STEP_MIN = 15;
const pad = (n: number) => String(n).padStart(2, '0');

export function shiftDate(value: string, dir: number, min = ''): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!m) return '';
  const next = toDateInput(new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + dir, 12).getTime());
  return min && next < min ? min : next;
}

export function shiftTime(value: string, dir: number): string {
  const m = /^(\d{2}):(\d{2})$/.exec(value);
  const mins = m ? Number(m[1]) * 60 + Number(m[2]) : 21 * 60;
  const base = Math.floor(mins / STEP_MIN) * STEP_MIN;
  const next = (((dir > 0 ? base + STEP_MIN : mins === base ? base - STEP_MIN : base) % 1440) + 1440) % 1440;
  return pad(Math.floor(next / 60)) + ':' + pad(next % 60);
}

export function dateLabel(value: string, now = Date.now()): string {
  if (value === toDateInput(now)) return t('Aujourd’hui');
  if (value === toDateInput(now + DAY)) return t('Demain');
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!m) return value;
  return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12).toLocaleDateString(intlLocale(), { weekday: 'short', day: 'numeric', month: 'short' });
}

const labelOf = (f: Field) => (f instanceof HTMLSelectElement ? f.selectedOptions[0]?.textContent ?? '' : f.type === 'date' ? (f.value ? dateLabel(f.value) : t('Choisir')) : f.value);

export function stepField(f: Field, dir: -1 | 1): boolean {
  let next = f.value;
  if (f instanceof HTMLSelectElement) {
    const opts = Array.from(f.options).filter((o) => !o.disabled);
    const i = opts.findIndex((o) => o.value === f.value);
    next = (opts[(i + dir + opts.length) % opts.length] as HTMLOptionElement).value;
  } else if (f.type === 'date') next = shiftDate(f.value || toDateInput(Date.now()), dir, f.min);
  else if (f.type === 'time') next = shiftTime(f.value, dir);
  if (f.disabled || !next || next === f.value) return false;
  f.value = next;
  f.dispatchEvent(new Event('input', { bubbles: true }));
  f.dispatchEvent(new Event('change', { bubbles: true }));
  return true;
}

const sourceOf = (btn: Element) => {
  const prev = btn.previousElementSibling;
  return prev instanceof HTMLInputElement || prev instanceof HTMLSelectElement ? prev : null;
};

export function syncFormSteps(root: ParentNode): void {
  root.querySelectorAll<Field>('input[type="date"], input[type="time"], select').forEach((f) => {
    let btn = f.nextElementSibling;
    if (!(btn instanceof HTMLButtonElement) || !btn.matches('[data-tv-step]')) {
      btn = document.createElement('button');
      btn.setAttribute('type', 'button');
      btn.className = 'tv-step';
      btn.setAttribute('data-tv-step', '');
      f.classList.add('tv-step-src');
      f.tabIndex = -1;
      f.after(btn);
    }
    const b = btn as HTMLButtonElement;
    b.disabled = f.disabled;
    const text = labelOf(f);
    if (b.textContent !== text) b.textContent = text;
    const label = f.id ? document.querySelector('label[for="' + f.id + '"]')?.textContent : '';
    b.setAttribute('aria-label', (label ? label + ' : ' : '') + text);
  });
}

export function bindFormSteps(root: HTMLElement): void {
  syncFormSteps(root);
  root.addEventListener('keydown', (e) => {
    const t = e.target instanceof Element ? e.target : null;
    if (!t) return;
    if (e.key === 'Enter' && t instanceof HTMLInputElement && (t.type === 'checkbox' || t.type === 'radio')) {
      e.preventDefault();
      t.click();
      return;
    }
    const btn = t.closest('[data-tv-step]');
    if (!btn || (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight')) return;
    e.preventDefault();
    e.stopPropagation();
    const f = sourceOf(btn);
    if (f && stepField(f, e.key === 'ArrowRight' ? 1 : -1)) syncFormSteps(root);
  });
  root.addEventListener('click', (e) => {
    const btn = e.target instanceof Element ? e.target.closest('[data-tv-step]') : null;
    const f = btn ? sourceOf(btn) : null;
    if (f && stepField(f, 1)) syncFormSteps(root);
  });
  root.addEventListener('input', () => syncFormSteps(root));
}
