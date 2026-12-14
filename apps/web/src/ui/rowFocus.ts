// Carte choisie au clavier / à la télécommande dans une rangée : marquée par des classes posées ici, au lieu de
// sélecteurs CSS `:has(:focus-visible)` / `:has(~ …)`. Ces sélecteurs obligeaient le navigateur à recalculer le style
// de toute la page à chaque déplacement du focus (×3 sur une box Android TV). Classes :
// - `.is-kf` sur l'enfant direct de la rangée qui contient le focus clavier (passe devant ses voisines) ;
// - `.kf-push` sur la rangée quand cet enfant est une carte (ou enveloppe une carte) qui grossit : les voisines
//   s'écartent (styles.css) ; `.kf-last` en plus quand c'est la dernière de la rangée.

export const ROWS = '.row, .f-posters, .wk-track, .ch-row, .tvh-zap';
const PUSH_ROWS = '.row, .f-posters, .wk-track';

let marked: { child: Element; row: Element } | null = null;

function clear(): void {
  if (!marked) return;
  marked.child.classList.remove('is-kf');
  marked.row.classList.remove('kf-push', 'kf-last');
  marked = null;
}

/** Enfant direct de la rangée la plus proche qui contient `t` (null hors rangée). */
export function rowChildOf(t: Element): { child: Element; row: Element } | null {
  for (let c: Element | null = t; c && c.parentElement; c = c.parentElement) {
    if (c.parentElement.matches(ROWS)) return { child: c, row: c.parentElement };
  }
  return null;
}

/** La carte focalisée grossit-elle (règles d'écartement de styles.css) ? */
export function pushes(t: Element, child: Element, row: Element): boolean {
  if (!row.matches(PUSH_ROWS)) return false;
  if (t === child) return t.matches('.card, .wk-card');
  return t.parentElement === child && t.matches('.card');
}

function keyboardFocus(t: Element): boolean {
  try { return t.matches(':focus-visible'); } catch { return true; }
}

export function markFocus(t: EventTarget | null): void {
  clear();
  if (!(t instanceof Element) || !keyboardFocus(t)) return;
  const at = rowChildOf(t);
  if (!at) return;
  marked = at;
  at.child.classList.add('is-kf');
  if (!pushes(t, at.child, at.row)) return;
  at.row.classList.add('kf-push');
  if (!at.child.nextElementSibling) at.row.classList.add('kf-last');
}

if (typeof document !== 'undefined') {
  document.addEventListener('focusin', (e) => markFocus(e.target), true);
  document.addEventListener('focusout', (e) => { if (!e.relatedTarget) clear(); }, true);
}
