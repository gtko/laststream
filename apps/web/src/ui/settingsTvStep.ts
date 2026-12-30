const SELECTS = '.set-main select.set-input';

const choices = (sel: HTMLSelectElement) => Array.from(sel.options).filter((o) => !o.disabled);

export function stepSelect(sel: HTMLSelectElement, dir: -1 | 1, wrap = false): boolean {
  const opts = choices(sel);
  if (sel.disabled || opts.length < 2) return false;
  const i = opts.findIndex((o) => o.value === sel.value);
  let n = i + dir;
  if (wrap) n = (n + opts.length) % opts.length;
  const next = opts[n];
  if (!next || next.value === sel.value) return false;
  sel.value = next.value;
  sel.dispatchEvent(new Event('change', { bubbles: true }));
  return true;
}

const sourceOf = (btn: Element) => (btn.previousElementSibling instanceof HTMLSelectElement ? btn.previousElementSibling : null);

export function syncSteps(root: ParentNode): void {
  root.querySelectorAll<HTMLSelectElement>(SELECTS).forEach((sel) => {
    let btn = sel.nextElementSibling;
    if (!(btn instanceof HTMLButtonElement) || !btn.matches('[data-set-step]')) {
      btn = document.createElement('button');
      btn.setAttribute('type', 'button');
      btn.className = 'set-step';
      btn.setAttribute('data-set-step', '');
      sel.classList.add('set-step-src');
      sel.tabIndex = -1;
      sel.after(btn);
    }
    const b = btn as HTMLButtonElement;
    b.disabled = sel.disabled;
    const text = sel.selectedOptions[0]?.textContent ?? '';
    if (b.textContent !== text) b.textContent = text;
    const label = sel.id ? document.querySelector('label[for="' + sel.id + '"] .set-row-l')?.textContent : '';
    if (label) b.setAttribute('aria-label', label + ' : ' + text);
  });
}

export function bindSteps(root: HTMLElement): void {
  root.addEventListener('keydown', (e) => {
    const btn = e.target instanceof Element ? e.target.closest('[data-set-step]') : null;
    if (!btn || (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight')) return;
    e.preventDefault();
    e.stopPropagation();
    const sel = sourceOf(btn);
    if (sel && stepSelect(sel, e.key === 'ArrowRight' ? 1 : -1)) syncSteps(root);
  });
  root.addEventListener('click', (e) => {
    const btn = e.target instanceof Element ? e.target.closest('[data-set-step]') : null;
    const sel = btn ? sourceOf(btn) : null;
    if (sel && stepSelect(sel, 1, true)) syncSteps(root);
  });
}
