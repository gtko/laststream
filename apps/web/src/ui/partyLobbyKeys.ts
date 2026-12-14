// Salon d'attente : flèches du clavier et de la télécommande (groupes de boutons radio, onglets, navigation spatiale en TV).

export const isTv = () => document.documentElement.dataset.device === 'tv';

/**
 * Flèche dans un groupe de boutons radio (réglages, sources) ou d'onglets : passe au voisin et le choisit. Hors d'un groupe,
 * la télécommande déplace le focus dans le salon (la navigation de la page est coupée dessous).
 */
export function groupArrow(e: KeyboardEvent, t: Element | null, vertical: boolean) {
  const group = t && t.closest<HTMLElement>('[role="radiogroup"], [role="tablist"]');
  if (!group || !t || (vertical && group.getAttribute('role') !== 'radiogroup')) { remoteArrow(e); return; }
  // Touche maintenue : une seule sélection (chaque flèche clique la ligne et peut envoyer des messages au salon).
  if (e.repeat) { e.preventDefault(); return; }
  const items = [...group.querySelectorAll<HTMLElement>('[role="radio"]:not(:disabled), [role="tab"]')];
  const i = items.indexOf(t as HTMLElement);
  if (i < 0) return;
  e.preventDefault();
  const next = items[(i + (e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length];
  if (!next) return;
  next.focus();
  next.click();
}

/** Télécommande : les flèches que le salon ne prend pas déplacent le focus dans le salon. */
export function remoteArrow(e: KeyboardEvent) {
  if (!isTv() || e.ctrlKey || e.altKey || e.metaKey) return;
  const t = e.target;
  if (t instanceof HTMLInputElement && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) return;
  e.preventDefault();
  const dir = ({ ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right' } as const)[e.key as 'ArrowUp'];
  void import('../remote/spatial').then((m) => { m.spatialMove(dir); });
}
