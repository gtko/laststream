// Révèle la barre de défilement d'un conteneur pendant qu'il défile (voir styles/scrollbars.css).
// Inactif en mode TV (data-device="tv") : pas de barres de défilement ni de bascule de classe à chaque image.
const root = document.documentElement;
const timers = new WeakMap<Element, ReturnType<typeof setTimeout>>();

document.addEventListener('scroll', (e) => {
  if (root.dataset.device === 'tv') return;
  const el = e.target === document ? root : e.target;
  if (!(el instanceof Element)) return;
  el.classList.add('is-scrolling');
  const prev = timers.get(el);
  if (prev !== undefined) clearTimeout(prev);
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
