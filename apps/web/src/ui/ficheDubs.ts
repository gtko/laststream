import { seasonDubs, type DubMark } from '../data/dubAvail';
import type { Json } from '../data/lt';
import { pendingSources } from '../sources/load';
import { t } from '../i18n';
import { detailEl } from './dom';
import { nextToWatch } from './fiche';
import type { SeasonEp } from './ficheSections';
import { state } from './state';
import { dubName, wantedDubLang } from './vfWatch';

function markDubs(list: Element, n: number, marks: Map<number, DubMark>, lang: string): void {
  for (const [e, mark] of marks) {
    const meta = list.querySelector('.ep[data-ep="' + n + ':' + e + '"] .ep-meta');
    if (!meta) continue;
    let badge = meta.querySelector<HTMLElement>('.ep-dub');
    if (!mark.dubbed) { badge?.remove(); continue; }
    if (!badge) {
      badge = document.createElement('span');
      badge.className = 'ep-dub';
      meta.append(' ', badge);
    }
    badge.textContent = lang === 'fr' ? dubName(lang) : lang.toUpperCase();
    badge.title = mark.sure ? t('Vérifié dans tes sources') : t('Déduit des épisodes voisins');
  }
}

export function fillDubs(m: Json, n: number, eps: readonly SeasonEp[], token: number): void {
  const list = detailEl?.querySelector<HTMLElement>('#f-eplist');
  const lang = wantedDubLang();
  if (token !== state.token || state.seasonEps?.n !== n || !list || !lang || n < 1 || m.origLangCode === lang) return;
  const today = new Date().toISOString().slice(0, 10);
  const aired = eps.flatMap((e) => (e.air_date && e.air_date <= today ? [{ episode: e.episode_number, airDate: e.air_date }] : []));
  const first = list.firstElementChild;
  const alive = (): boolean => token === state.token && first !== null && first.parentElement === list;
  const next = nextToWatch(m);
  const ready = next && next.s === n ? pendingSources({ type: 'tv', id: String(m.id), season: n, episode: next.e }) : null;
  void seasonDubs({ id: String(m.id), season: n, lang, eps: aired, alive, ready, onMarks: (marks) => markDubs(list, n, marks, lang) });
}
