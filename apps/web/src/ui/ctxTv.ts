/* Menu contextuel en mode TV (OK maintenu, ui/tvHold.ts) : nom de l'élément en tête, « ↩ Retour pour fermer » au pied,
 * menu placé à côté de l'élément choisi plutôt que par-dessus (pas de pointeur à la télécommande). */
import { t as tr } from '../i18n';
import { state } from './state.js';

/** Cible du menu, telle que la donne ctxTarget (ui/ctxmenu.ts) : seuls les champs utiles ici. */
interface TvTarget { kind: string; key?: string; name?: string; season?: number; episode?: number; model?: { name?: string } }

const catalogName = (key?: string): string => (key ? (state.byKey.get(key) as { name?: string } | undefined)?.name || '' : '');

/** Nom par type de cible. */
const HEADINGS: Record<string, (t: TvTarget) => string> = {
  episode: (t) => (t.model?.name || '') + ' · ' + tr('S{s} · É{e}', { s: t.season ?? '', e: t.episode ?? '' }),
  fiche: (t) => t.model?.name || '',
  video: (t) => t.name || '',
  title: (t) => catalogName(t.key),
  show: (t) => catalogName(t.key),
};

/** Nom affiché en tête du menu (vide : pas d'en-tête). */
export function tvHeading(t: TvTarget): string {
  return HEADINGS[t.kind]?.(t) ?? '';
}

/** Menu à côté de l'élément (à droite, sinon à gauche), haut aligné, toujours dans l'écran. */
export function placeBeside(menu: HTMLElement, anchor: DOMRect): void {
  const w = menu.offsetWidth;
  const h = menu.offsetHeight;
  const gap = 18;
  let left = anchor.right + gap;
  if (left + w > window.innerWidth - 8) left = anchor.left - gap - w;
  if (left < 8) left = Math.max(8, Math.min(anchor.left, window.innerWidth - w - 8));
  menu.style.left = left + 'px';
  menu.style.top = Math.max(8, Math.min(anchor.top, window.innerHeight - h - 8)) + 'px';
}

const part = (tag: string, cls: string): HTMLElement => {
  const el = document.createElement(tag);
  el.className = cls;
  el.setAttribute('aria-hidden', 'true');
  return el;
};

/** Nom en tête (s'il est connu), « ↩ Retour pour fermer » au pied. */
export function tvFrame(menu: HTMLElement, name: string): void {
  if (name) {
    const head = part('div', 'ctx-tvhead');
    head.textContent = name;
    menu.prepend(head);
  }
  const foot = part('p', 'ctx-hint ctx-tvfoot');
  const kbd = document.createElement('kbd');
  kbd.textContent = '↩';
  foot.append(kbd, ' ' + tr('Retour pour fermer'));
  menu.append(foot);
}
