/* Barre du haut qui s'adapte à la largeur réelle (menu « priorité + ») : quand les liens du menu principal ne tiennent plus
 * entre le logo et les actions (recherche, téléchargements, amis, profil), les derniers passent un à un dans « Explorer ».
 * Mesuré, pas de seuil en pixels : la place dépend de la langue, des entrées affichées (Streaming, Ensemble), de la barre
 * des amis ouverte et du champ de la page Recherche. Si même sans lien rien ne tient, « Ce soir ? » perd son libellé. */

/** Nombre de liens à replier, en partant de la fin, pour regagner `overflow` pixels (chaque lien libère sa largeur + l'écart). */
export function foldCount(widths: readonly number[], gap: number, overflow: number): number {
  let freed = 0;
  let n = 0;
  while (freed < overflow && n < widths.length) {
    freed += widths[widths.length - 1 - n]! + gap;
    n += 1;
  }
  return n;
}

const EPS = 0.5;

/** Dépassement de la barre : le menu déborde de sa boîte, ou la barre elle-même déborde de l'écran. */
function overflowOf(bar: HTMLElement, nav: HTMLElement): number {
  const last = nav.lastElementChild as HTMLElement | null;
  const navOver = last ? last.getBoundingClientRect().right - nav.getBoundingClientRect().right : 0;
  return Math.max(navOver, bar.scrollWidth - bar.clientWidth);
}

/** Replie les liens qui ne tiennent pas et affiche leurs équivalents dans le menu « Explorer ». */
export function fitTopbar(bar: HTMLElement): void {
  const nav = bar.querySelector<HTMLElement>('.nav');
  if (!nav) return;
  const links = Array.from(nav.querySelectorAll<HTMLElement>(':scope > .nav-wide'));
  bar.classList.remove('nav-tight');
  links.forEach((a) => a.classList.remove('is-folded'));
  // Liens masqués par la feuille de style (tabbar des petits écrans) : toujours repliés.
  const shown = links.filter((a) => getComputedStyle(a).display !== 'none');
  const folded = new Set(links.filter((a) => !shown.includes(a)));
  const overflow = overflowOf(bar, nav);
  if (overflow > EPS) {
    const gap = parseFloat(getComputedStyle(nav).columnGap) || 0;
    const n = foldCount(shown.map((a) => a.getBoundingClientRect().width), gap, overflow);
    shown.slice(shown.length - n).forEach((a) => folded.add(a));
  }
  folded.forEach((a) => a.classList.add('is-folded'));
  if (folded.size === links.length && overflowOf(bar, nav) > EPS) bar.classList.add('nav-tight');
  const ids = new Set(Array.from(folded, (a) => a.dataset.navId));
  const compact = nav.querySelector<HTMLElement>('.nav-pop-compact');
  if (!compact) return;
  let any = false;
  compact.querySelectorAll<HTMLElement>('li[data-nav-id]').forEach((li) => {
    const on = ids.has(li.dataset.navId);
    li.hidden = !on;
    any = any || on;
  });
  compact.hidden = !any;
}

const watched = new WeakSet<Element>();
let resize: ResizeObserver | null = null;

/** Ajuste toutes les barres affichées ; les nouvelles sont suivies (redimensionnement de leur boîte). */
export function fitAllTopbars(): void {
  document.querySelectorAll<HTMLElement>('.topbar').forEach((bar) => {
    if (resize && !watched.has(bar)) {
      watched.add(bar);
      resize.observe(bar);
    }
    fitTopbar(bar);
  });
}

let ready = false;
/** Suit l'apparition des barres (chaque page rend la sienne), la largeur de l'écran et le chargement des polices. */
export function initTopnavFit(): void {
  if (ready || typeof window === 'undefined') return;
  ready = true;
  if (typeof ResizeObserver !== 'undefined') {
    resize = new ResizeObserver((entries) => entries.forEach((e) => fitTopbar(e.target as HTMLElement)));
  }
  let queued = false;
  const schedule = () => {
    if (queued) return;
    queued = true;
    queueMicrotask(() => { queued = false; fitAllTopbars(); });
  };
  if (typeof MutationObserver !== 'undefined') {
    new MutationObserver((records) => {
      if (records.some((r) => Array.from(r.addedNodes).some((n) => n instanceof Element && (n.matches('.topbar, .nav-wide') || !!n.querySelector('.topbar'))))) schedule();
    }).observe(document.body, { childList: true, subtree: true });
  }
  window.addEventListener('resize', schedule, { passive: true });
  void document.fonts?.ready.then(schedule, () => undefined);
  schedule();
}
