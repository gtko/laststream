const root = document.documentElement;
const timers = new WeakMap<Element, ReturnType<typeof setTimeout>>();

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

document.addEventListener('mousemove', (e) => {
  if (root.dataset.device === 'tv') return;
  const near = root.clientWidth - e.clientX < 24;
  if (near !== root.classList.contains('sb-near')) root.classList.toggle('sb-near', near);
}, { passive: true });
document.addEventListener('mouseleave', () => {
  if (root.dataset.device !== 'tv') root.classList.remove('sb-near');
});
