/* Navigation spatiale de la télécommande (LAST-1690) : les flèches du téléphone déplacent le focus vers l'élément le plus
 * proche dans la direction voulue, sur toute la page (rangées de l'accueil comprises). Les vues qui gèrent déjà leurs flèches
 * (fiche, lecteur, panneaux) passent avant : ce module ne sert que quand personne n'a pris la touche (voir screen.ts). */

export type Dir = 'up' | 'down' | 'left' | 'right';

// Les ••• et ✕ des cartes ne sont pas des cibles (comme NAV_SEL d'events.js) : la carte reste l'unique cible.
const FOCUSABLE = 'button:not([disabled]):not(.t-more):not(.t-remove), a[href], input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

export interface Box { left: number; top: number; width: number; height: number }

/**
 * Indice du meilleur candidat depuis `from` dans la direction `dir`, ou -1. Fonction pure, testée : un candidat doit être
 * franchement de ce côté ; on préfère le plus proche sur l'axe, puis le mieux aligné (l'écart latéral compte double).
 */
export function pickNext(from: Box, candidates: readonly Box[], dir: Dir): number {
  const cx = from.left + from.width / 2;
  const cy = from.top + from.height / 2;
  let best = -1;
  let bestScore = Infinity;
  candidates.forEach((b, i) => {
    const bx = b.left + b.width / 2;
    const by = b.top + b.height / 2;
    let along: number;
    let across: number;
    switch (dir) {
      case 'right': along = b.left - (from.left + from.width); across = Math.abs(by - cy); if (bx <= cx + 1) return; break;
      case 'left': along = from.left - (b.left + b.width); across = Math.abs(by - cy); if (bx >= cx - 1) return; break;
      case 'down': along = b.top - (from.top + from.height); across = Math.abs(bx - cx); if (by <= cy + 1) return; break;
      default: along = from.top - (b.top + b.height); across = Math.abs(bx - cx); if (by >= cy - 1) return; break;
    }
    const score = Math.max(0, along) + 2 * across;
    if (score < bestScore) { bestScore = score; best = i; }
  });
  return best;
}

/** Couche active : fenêtre modale ouverte, sinon la page. */
function scope(): ParentNode {
  const modal = document.getElementById('modal');
  if (modal && !modal.hidden) return modal;
  const veil = document.querySelector('.sh-veil');
  return veil ?? document;
}

const visible = (el: Element): boolean => {
  const r = el.getBoundingClientRect();
  return r.width > 0 && r.height > 0 && !el.closest('[hidden], [inert], [aria-hidden="true"]');
};

/** Déplace le focus ; vrai si un élément l'a reçu. */
export function spatialMove(dir: Dir): boolean {
  const all = Array.from(scope().querySelectorAll<HTMLElement>(FOCUSABLE)).filter(visible);
  if (!all.length) return false;
  const cur = document.activeElement;
  let target: HTMLElement | undefined;
  if (!(cur instanceof HTMLElement) || cur === document.body || !all.includes(cur)) {
    // Rien de sélectionné : le premier élément visible à l'écran, en haut à gauche.
    const onScreen = all.filter((el) => { const r = el.getBoundingClientRect(); return r.bottom > 0 && r.top < innerHeight; });
    target = (onScreen.length ? onScreen : all).sort((a, b) => { const ra = a.getBoundingClientRect(); const rb = b.getBoundingClientRect(); return ra.top - rb.top || ra.left - rb.left; })[0];
  } else {
    const others = all.filter((el) => el !== cur && !cur.contains(el));
    const i = pickNext(cur.getBoundingClientRect(), others.map((el) => el.getBoundingClientRect()), dir);
    target = i >= 0 ? others[i] : undefined;
  }
  if (!target) return false;
  // Focus « visible » : l'anneau s'affiche même si le dernier geste sur l'écran était un clic (voir visibleFocus.ts).
  target.focus({ preventScroll: true, focusVisible: true } as FocusOptions);
  target.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'smooth' });
  return true;
}
