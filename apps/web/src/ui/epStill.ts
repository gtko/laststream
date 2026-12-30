const EP_STILL = '.lp-ep-still, .ep-still';

export function stillFallback(img: HTMLImageElement) {
  const box = img.parentElement;
  if (box && box.matches(EP_STILL)) box.classList.add('is-fb');
  const fb = img.getAttribute('data-fb');
  img.removeAttribute('data-fb');
  if (fb && img.getAttribute('src') !== fb) img.setAttribute('src', fb);
  else img.remove();
  return box;
}

let bound = false;

function bindStillFallback(root = globalThis.document) {
  if (bound || !root) return;
  bound = true;
  root.addEventListener('error', (e) => {
    const t = e.target as HTMLImageElement | null;
    if (t && t.tagName === 'IMG' && t.hasAttribute('data-still')) stillFallback(t);
  }, true);
}

bindStillFallback();
