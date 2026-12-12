/* « Qui est à l'écran ? » : touches de la filmographie dans le panneau (hors de whoView, qui ne doit plus grossir). */

/** Droite : du titre vers son bouton « plus tard » ; gauche : retour au titre. Faux : la flèche change de visage. */
export function worksSideways(k: string): boolean {
  const a = document.activeElement as HTMLElement;
  const row = a.closest('.lp-who-work-row');
  if (!row) return false;
  if (k === 'ArrowRight' && a.classList.contains('lp-who-work')) {
    const lb = row.querySelector<HTMLElement>('.lp-who-later');
    if (lb) { lb.focus({ preventScroll: true }); return true; }
    return false;
  }
  if (k === 'ArrowLeft' && a.classList.contains('lp-who-later')) {
    row.querySelector<HTMLElement>('.lp-who-work')?.focus({ preventScroll: true });
    return true;
  }
  return false;
}
