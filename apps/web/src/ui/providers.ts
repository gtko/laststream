/* Port du prototype (voir tools/port-prototype.mjs). */
import { tmdb } from '../data/lt';
import { getRegion } from '../data/prefs';
import { IMG } from './constants.js';
import { detailEl } from './dom.js';
import { state } from './state.js';
import { esc } from './util';
import { t } from '../i18n';
import type { Json } from '../data/lt';

/** Fournisseur affiché (nom et logo). */
type Provider = { name: string; logo: string };
/** Où regarder un titre : lien JustWatch et fournisseurs par mode d'accès. */
export type Providers = { link: string; flatrate: Provider[]; free: Provider[]; rent: Provider[]; buy: Provider[] };
type ProviderGroup = 'flatrate' | 'free' | 'rent' | 'buy';

// ---------- Où regarder (TMDB / JustWatch, France) ----------
const providerPromises = new Map<string, Promise<Providers>>();
export function fetchProviders(type: string, id: unknown): Promise<Providers> {
  const key = type + ':' + String(id);
  if (!providerPromises.has(key)) {
    const p = tmdb(type + '/' + id + '/watch/providers').then((j: Json): Providers => {
      const fr = (j && j.results && j.results[getRegion().code]) || {};
      const map = (list: Json[] | undefined): Provider[] => (list || []).slice().sort((a, b) => (a.display_priority || 99) - (b.display_priority || 99))
        .filter((x) => x.logo_path).map((x) => ({ name: x.provider_name, logo: IMG('w92', x.logo_path) }));
      return {
        link: fr.link || '',
        flatrate: map(fr.flatrate),
        free: map((fr.free || []).concat(fr.ads || [])),
        rent: map(fr.rent),
        buy: map(fr.buy),
      };
    });
    p.catch(() => providerPromises.delete(key));
    providerPromises.set(key, p);
  }
  return providerPromises.get(key)!;
}

export function providersHTML(pr: Providers) {
  const groups: [ProviderGroup, string, number][] = [['flatrate', t('Disponible sur :'), 6], ['free', t('Gratuit'), 4], ['rent', t('Location'), 4], ['buy', t('Achat'), 4]];
  const seen = new Set<string>();
  const parts: string[] = [];
  groups.forEach(([k, label, max]) => {
    const list = pr[k].filter((x) => !seen.has(x.name)).slice(0, max);
    list.forEach((x) => seen.add(x.name));
    if (!list.length) return;
    parts.push('<div class="prov-g"><span class="prov-l">' + label + '</span><span class="prov-logos">' + list.map((x) =>
      '<img src="' + esc(x.logo) + '" alt="' + esc(x.name) + '" title="' + esc(x.name) + '" width="36" height="36" loading="lazy" decoding="async">').join('') + '</span></div>');
  });
  if (!parts.length) return '<p class="prov-none">' + t('Pas disponible en streaming {where}', { where: getRegion().where }) + '</p>';
  const inner = parts.join('');
  return pr.link
    ? '<a class="prov" href="' + esc(pr.link) + '" target="_blank" rel="noopener noreferrer" aria-label="' + t('Où regarder {where} (ouvre TMDB / JustWatch dans un nouvel onglet)', { where: getRegion().where }) + '">' + inner + '</a>'
    : '<div class="prov">' + inner + '</div>';
}

export async function fillProviders(m: { type: string; id: unknown }, token: unknown) {
  const slot = (detailEl as HTMLElement).querySelector('#f-prov');
  if (!slot) return;
  try {
    const pr = await fetchProviders(m.type, m.id);
    if (token !== state.token) return;
    slot.innerHTML = providersHTML(pr); // eslint-disable-line laststream/no-html-sink -- textes échappés par esc()
  } catch (_) { /* section masquée */ }
}
