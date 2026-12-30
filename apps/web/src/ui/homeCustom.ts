/* Rangées ajoutées par le profil sur l'accueil (data/homeLayout.ts) : remplies à l'approche de l'écran, avec les
 * mêmes affiches et filtres que les autres rangées (titres vus ou masqués, disponibilité). Branche aussi le menu « ⋯ »
 * des rangées et relit la disposition sur le compte (changée sur un autre appareil). Chargé à la demande. */
import { getLayout, loadLayout, type CustomRow } from '../data/homeLayout';
import { fetchRowTitles, type RawTitle } from '../data/homeRowSources';
import { keepVisible } from '../data/homeFilters';
import { channelsOn } from '../data/flags';
import { filterAvailable } from './avail';
import { register, toItem } from './catalog';
import { row, section } from './fragments';
import { settleBlock } from './homeGhost';
import { mountRowMenus } from './homeRowMenu';
import { socialAvailable } from './socialButton';
import { observeTiles, posterCard } from './tiles';

/** Une rangée ajoutée qui garde moins de titres que ça n'est pas affichée (pas de rangée presque vide). */
export const MIN_TITLES = 3;
const AHEAD = '0px 0px 1400px 0px'; // rangée prête bien avant d'arriver à l'écran

export interface CustomDeps {
  rerender: () => void;
  /** Accueil encore à l'écran (relecture du compte). */
  onScreen: () => boolean;
}

type Item = { key: string };

/** Titres affichables d'une rangée : enregistrés, filtrés (vus, masqués), disponibles. */
export async function prepareTitles(raw: RawTitle[]): Promise<Item[]> {
  const items = raw.map((r) => register(toItem(r, r.media_type)) as Item);
  return keepVisible(await filterAvailable(items) as never) as Item[];
}

/** Remplit l'emplacement d'une rangée ajoutée. Faux si elle reste vide. */
export async function fillCustomRow(slot: HTMLElement, r: CustomRow): Promise<boolean> {
  const items = await prepareTitles(await fetchRowTitles(r.src));
  if (!slot.isConnected || items.length < MIN_TITLES) return false;
  // eslint-disable-next-line laststream/no-html-sink -- gabarit local, textes venus de l’API ou de l’utilisateur échappés par esc()
  slot.innerHTML = section('hc-' + r.id, r.title, items, (l: Item[]) => row(l.map((it) => posterCard(it)).join('')));
  observeTiles(slot);
  return true;
}

/** Lance `run` quand `el` approche de l'écran (ou tout de suite sans IntersectionObserver). */
function whenNear(el: Element, run: () => void): void {
  if (!('IntersectionObserver' in window)) { run(); return; }
  const io = new IntersectionObserver((entries) => {
    if (!entries.some((e) => e.isIntersecting)) return;
    io.disconnect();
    run();
  }, { rootMargin: AHEAD });
  io.observe(el);
}

let stopMenus: (() => void) | null = null;

export function mountHomeCustom(deps: CustomDeps): void {
  const rows = document.querySelector('#main .rows');
  if (!rows) return;
  const byId = new Map(getLayout().rows.map((r) => [r.id, r]));
  rows.querySelectorAll<HTMLElement>('.hc-slot[data-hc]').forEach((slot) => {
    const r = byId.get(slot.dataset.hc ?? '');
    if (r) whenNear(slot, () => { void fillCustomRow(slot, r).catch(() => false).finally(() => settleBlock(r.id)); });
  });
  stopMenus?.();
  stopMenus = mountRowMenus(rows, { rerender: deps.rerender, social: socialAvailable(), channels: channelsOn() });
  void loadLayout().then((changed) => { if (changed && deps.onScreen()) deps.rerender(); });
}
