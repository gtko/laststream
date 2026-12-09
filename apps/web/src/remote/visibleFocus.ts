/* Focus visible quand l'écran est piloté par le téléphone (télécommande, LAST-1690).
 * Les touches du téléphone arrivent en événements clavier synthétiques : le navigateur ne les compte pas comme une vraie
 * frappe, donc le focus qu'elles déplacent ne prend pas :focus-visible (surtout après un clic de souris sur l'écran), et
 * l'anneau de focus ne s'affichait pas. Deux parades :
 * - pendant une commande, chaque focus() est demandé « visible » (option focusVisible, navigateurs récents) ;
 * - l'élément actif porte data-remote-focus, qui dessine l'anneau partout ailleurs (styles.css). */

const ATTR = 'data-remote-focus';

/** Exécute `fn` en rendant visible tout focus donné pendant ce temps. */
export function withVisibleFocus<T>(fn: () => T): T {
  const proto = HTMLElement.prototype;
  const nativeFocus = proto.focus;
  proto.focus = function focusVisible(this: HTMLElement, options?: FocusOptions): void {
    nativeFocus.call(this, { ...options, focusVisible: true } as FocusOptions);
  };
  try {
    return fn();
  } finally {
    proto.focus = nativeFocus;
  }
}

/** Marque l'élément actif (et lui seul) comme choisi à la télécommande. */
export function markRemoteFocus(): void {
  const el = document.activeElement;
  for (const old of document.querySelectorAll('[' + ATTR + ']')) if (old !== el) old.removeAttribute(ATTR);
  if (el instanceof HTMLElement && el !== document.body) el.setAttribute(ATTR, '');
}

/** Après une commande : marque tout de suite, puis à l'image suivante (focus déplacé plus tard par la vue). */
export function showRemoteFocus(): void {
  markRemoteFocus();
  requestAnimationFrame(markRemoteFocus);
}
