const root = document.documentElement;
const NAV_KEYS = new Set(['Tab', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Enter', ' ', 'Home', 'End', 'PageUp', 'PageDown', 'Escape', 'GoBack', 'BrowserBack']);

function set(mode: string) {
  if (root.dataset.input !== mode) root.dataset.input = mode;
}

if (typeof matchMedia === 'function' && matchMedia('(any-pointer: none)').matches) set('kbd');

document.addEventListener('keydown', (e) => {
  if (!e.ctrlKey && !e.metaKey && !e.altKey && NAV_KEYS.has(e.key)) set('kbd');
}, true);
document.addEventListener('pointerdown', () => set('pointer'), true);
export {};
