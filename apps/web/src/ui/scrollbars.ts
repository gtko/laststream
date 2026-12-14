// Révèle la barre de défilement d'un conteneur pendant qu'il défile (voir styles/scrollbars.css).
// Coût : une classe posée sur un élément invalide le style de tout son sous-arbre. La classe n'est donc posée qu'au
// début du défilement (pas à chaque événement), et jamais sur la racine de la page en mode TV, où il n'y a pas de barre
// (sinon toute la page recalcule son style à chaque image de défilement : 200 ms par image sur une box Android TV).
const root = document.documentElement;
const timers = new WeakMap<Element, ReturnType<typeof setTimeout>>();

/** Élément qui défile : la classe le révèle-t-elle ? (exporté pour les tests) */
export function marksScrolling(el: Element): boolean {
  return !(el === root && root.dataset.device === 'tv');
}

document.addEventListener('scroll', (e) => {
  if (root.dataset.device === 'tv') return;
  const el = e.target === document ? root : e.target;
  if (!(el instanceof Element) || !marksScrolling(el)) return;
  if (!el.classList.contains('is-scrolling')) el.classList.add('is-scrolling');
  clearTimeout(timers.get(el));
  timers.set(el, setTimeout(() => el.classList.remove('is-scrolling'), 900));
}, { capture: true, passive: true });

// Barre de la page : visible quand la souris approche du bord droit.
document.addEventListener('mousemove', (e) => {
  if (root.dataset.device === 'tv') return;
  const near = root.clientWidth - e.clientX < 24;
  if (near !== root.classList.contains('sb-near')) root.classList.toggle('sb-near', near);
}, { passive: true });
document.addEventListener('mouseleave', () => {
  if (root.dataset.device !== 'tv') root.classList.remove('sb-near');
});
