// Images TMDB en deux temps : la miniature (92 px, ~3 Ko, souvent déjà en cache) s'affiche floue tout de suite en fond de
// l'<img>, puis la bonne taille la recouvre dès qu'elle est décodée. Plus de cases vides qui « pop » en descendant, ni
// après la virtualisation de l'accueil (homeBlocks : src retiré puis remis). Logos (PNG/SVG transparents) exclus.

const TMDB = /^(https:\/\/image\.tmdb\.org\/t\/p\/)(w\d+|original)(\/[^?#]+\.jpe?g)$/i;
const SMALL = 'w92';
/** Tailles déjà petites : la miniature n'apporterait rien. */
const TINY = new Set(['w45', 'w92', 'w154']);

/** Miniature floue à montrer avant `src` ('' si l'image n'en a pas besoin). */
export function placeholderFor(src: string): string {
  const m = TMDB.exec(src);
  if (!m || TINY.has(m[2]!.toLowerCase())) return '';
  return m[1] + SMALL + m[3];
}

function done(img: HTMLImageElement): void {
  img.classList.remove('lqip');
  img.style.removeProperty('background-image');
}

/** Pose la miniature en fond de l'image tant que la grande n'est pas affichée. */
export function progressive(img: HTMLImageElement): void {
  const src = img.getAttribute('src') || '';
  const lo = placeholderFor(src);
  if (!lo || (img.complete && img.naturalWidth > 0)) { if (img.classList.contains('lqip')) done(img); return; }
  img.classList.add('lqip');
  img.style.backgroundImage = 'url("' + lo + '")';
  img.addEventListener('load', () => done(img), { once: true });
  img.addEventListener('error', () => done(img), { once: true });
}

function scan(node: Node): void {
  if (!(node instanceof Element)) return;
  if (node instanceof HTMLImageElement) { progressive(node); return; }
  if (!node.firstElementChild) return;
  node.querySelectorAll<HTMLImageElement>('img[src*="image.tmdb.org/t/p/"]').forEach(progressive);
}

/** Suit les images ajoutées ou rechargées dans la page. */
export function startProgressive(root: Node = document.body): MutationObserver {
  const mo = new MutationObserver((records) => {
    for (const r of records) {
      if (r.type === 'attributes') { if (r.target instanceof HTMLImageElement) progressive(r.target); continue; }
      r.addedNodes.forEach(scan);
    }
  });
  mo.observe(root, { childList: true, subtree: true, attributes: true, attributeFilter: ['src'] });
  scan(root);
  return mo;
}

if (typeof document !== 'undefined' && document.body && typeof MutationObserver === 'function') startProgressive();
