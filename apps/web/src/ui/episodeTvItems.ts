import { userStore } from '../data/userStore';
import { t as tr } from '../i18n';
import { ICON } from './icons';
import { openPreviously } from './previously';
import { rateFromMenu } from './rate';
import { openSources } from './sources-ui';

interface EpModel { key: string; id: number | string; name: string; backdropPath?: string | null }
export interface EpTarget { el: Element; season: number; episode: number; model: EpModel }
export interface MenuItem { id: string; label: string; icon: string; run: () => unknown }

const play = (t: EpTarget): void => {
  const m = t.model;
  openSources({ type: 'tv', id: String(m.id), name: m.name, season: t.season, episode: t.episode, key: m.key }, t.el);
};

const headerAction = (sel: string): HTMLElement | null => document.querySelector<HTMLElement>('#detail ' + sel);

function restartItem(t: EpTarget): MenuItem[] {
  const p = userStore.getProgress(t.model.key, t.season, t.episode);
  if (!p || p.position < 30 || userStore.isWatched(t.model.key, t.season, t.episode)) return [];
  return [{
    id: 'restart', label: tr('Reprendre du début'), icon: ICON.back,
    run: () => { userStore.setProgress({ ...p, position: 0 }); play(t); },
  }];
}

function previouslyItem(t: EpTarget): MenuItem[] {
  if (t.season <= 1 && t.episode <= 1) return [];
  const m = t.model;
  return [{
    id: 'previously', label: tr('Précédemment (sans spoiler)'), icon: ICON.info,
    run: () => openPreviously({ key: m.key, id: m.id, name: m.name, backdrop: m.backdropPath ?? null, s: t.season, e: t.episode, opener: t.el, gate: true })
      .then((go) => { if (go) play(t); }),
  }];
}

function headerItems(): MenuItem[] {
  const out: MenuItem[] = [];
  const dl = headerAction('[data-dl-season]:not([hidden])');
  if (dl) out.push({ id: 'dl-season', label: tr('Télécharger la saison'), icon: ICON.download, run: () => dl.click() });
  const seen = headerAction('[data-season-watch]');
  if (seen) out.push({ id: 'season-seen', label: tr('Marquer la saison comme vue'), icon: ICON.check, run: () => seen.click() });
  const series = headerAction('[data-series-watch="1"]');
  if (series) out.push({ id: 'series-seen', label: tr('Marquer toute la série comme vue'), icon: ICON.check, run: () => series.click() });
  return out;
}

export function tvEpisodeExtras(t: EpTarget): MenuItem[] {
  return [
    ...restartItem(t),
    ...previouslyItem(t),
    ...headerItems(),
    { id: 'rate', label: tr('Noter la série'), icon: ICON.star, run: () => rateFromMenu(t.model.key) },
  ];
}
