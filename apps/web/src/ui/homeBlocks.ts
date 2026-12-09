/* Rangées de l'accueil posées dans l'ordre du profil (data/homeLayout.ts) : chaque emplacement est enveloppé dans un
 * bloc `.hb[data-hb]` que l'éditeur et le menu « ⋯ » d'une rangée déplacent ou retirent. Les rangées masquées ne sont
 * pas posées du tout : leur module ne trouve pas son emplacement et ne charge rien. Code léger : il est au démarrage. */
import { getLayout, visibleOrder, type HomeLayout } from '../data/homeLayout';
import { t as tr } from '../i18n';

export interface HomeAvail {
  social: boolean;
  channels: boolean;
}

/** Rangées de l'application proposées sur cet accueil (amis et chaînes selon le compte et les réglages). */
export function availableBlocks(o: HomeAvail): string[] {
  const off = new Set([...(o.social ? [] : ['social']), ...(o.channels ? [] : ['chan'])]);
  return ['cont', 'scenes', 'pick', 'later', 'chan', 'social', 'follow', 'ai', 'top', 'ed', 'feat', 'wk', 'up', 'live', 'tonight', 'shows', 'reg', 'svc', 'col', 'lib'].filter((id) => !off.has(id));
}

/** L'encart promotionnel suit la troisième rangée affichée. */
const PROMO_AFTER = 3;

const wrap = (id: string, inner: string): string => '<div class="hb" data-hb="' + id + '">' + inner + '</div>';
const customSlot = (id: string): string => '<div id="hc-' + id + '" class="hc-slot" data-hc="' + id + '"></div>';

/** Bouton d'entrée de l'éditeur, en bas de l'accueil. */
export const editEntryHTML = (): string =>
  '<div class="hb-edit"><a class="btn btn-ghost hb-edit-btn" href="#/accueil/modifier" data-go>' +
  '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>' +
  tr('Personnaliser l’accueil') + '</a></div>';

/**
 * HTML des rangées dans l'ordre du profil. `slots` : contenu de chaque rangée de l'application (emplacement vide ou
 * rangée déjà rendue). L'encart promotionnel (`promo`) suit la troisième rangée affichée.
 */
export function arrangeHome(slots: Record<string, string>, avail: HomeAvail, promo: string, layout: HomeLayout = getLayout()): string {
  const ids = visibleOrder(layout, availableBlocks(avail));
  const custom = new Set(layout.rows.map((r) => r.id));
  const parts = ids.map((id) => wrap(id, custom.has(id) ? customSlot(id) : (slots[id] ?? '')));
  parts.splice(Math.min(PROMO_AFTER, parts.length), 0, promo);
  return parts.join('') + editEntryHTML();
}
