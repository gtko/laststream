/* Réglages à la télécommande : une liste déroulante ne s'ouvre pas avec les flèches d'une TV. Sur TV, chaque liste des
 * Réglages est doublée d'un bouton « ◀ valeur ▶ » : ← et → passent à la valeur voisine, OK à la suivante (en boucle).
 * La liste d'origine reste la source de vérité (elle reçoit l'événement `change`, comme si on l'avait utilisée). */

const SELECTS = '.set-main select.set-input';

/** Options qu'on peut choisir, dans l'ordre. */
const choices = (sel: HTMLSelectElement) => Array.from(sel.options).filter((o) => !o.disabled);

/**
 * Passe à la valeur voisine (`dir` : -1 ou +1). `wrap` : après la dernière, revient à la première. Émet `change` si la
 * valeur a bougé, et renvoie alors true.
 */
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

/** Pose (ou remet à jour) le bouton « ◀ valeur ▶ » de chaque liste de `root`. */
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

/** Branche les boutons de `root` (délégué : survit aux rendus). */
export function bindSteps(root: HTMLElement): void {
  root.addEventListener('keydown', (e) => {
    const btn = e.target instanceof Element ? e.target.closest('[data-set-step]') : null;
    if (!btn || (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight')) return;
    e.preventDefault();
    e.stopPropagation(); // sinon la navigation spatiale quitte la ligne
    const sel = sourceOf(btn);
    if (sel && stepSelect(sel, e.key === 'ArrowRight' ? 1 : -1)) syncSteps(root);
  });
  root.addEventListener('click', (e) => {
    const btn = e.target instanceof Element ? e.target.closest('[data-set-step]') : null;
    const sel = btn ? sourceOf(btn) : null;
    if (sel && stepSelect(sel, 1, true)) syncSteps(root);
  });
}
