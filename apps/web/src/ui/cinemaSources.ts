import { loadSources, type LoadedSources, type SourceRequest } from '../sources/load';
import { sourceMode } from '../mediaServers/presence';
import { findTitle, getServers } from '../mediaServers/store';
import { ICON } from './icons';
import { esc } from './util';
import { t } from '../i18n';

interface CinemaModel { type: 'movie' | 'tv'; id: number | string; name: string; key: string; imdbId?: string }

export async function hasCopy(m: CinemaModel, load: (r: SourceRequest) => Promise<LoadedSources> = loadSources): Promise<boolean> {
  const mode = sourceMode();
  if (mode === 'none') return false;
  if (mode === 'owned') {
    const tmdb = Number(m.id);
    for (const s of getServers()) {
      if (s.enabled && await findTitle(s.id, { type: m.type, tmdb, imdb: m.imdbId || undefined }).catch(() => null)) return true;
    }
    return false;
  }
  const req: SourceRequest = { type: m.type, id: String(m.id), name: m.name, key: m.key, season: m.type === 'tv' ? 1 : null, episode: m.type === 'tv' ? 1 : null };
  const r = await load(req).catch(() => null);
  return !!r && !r.notYetDigital && r.views.length > 0;
}

export function showCinemaPlay(root: ParentNode): boolean {
  const follow = root.querySelector<HTMLElement>('#f-actions > .is-cinema');
  if (!follow || root.querySelector('#f-actions > [data-play]')) return false;
  follow.classList.replace('btn-primary', 'btn-ghost');
  const tmp = document.createElement('div');
  tmp.innerHTML = '<button type="button" class="btn btn-primary btn-pill" data-play>' + ICON.play + '<span class="f-play-label">' + esc(t('Lecture')) + '</span></button>'; // eslint-disable-line laststream/no-html-sink
  follow.before(tmp.firstElementChild as Element);
  return true;
}

export async function checkCinemaSources(m: CinemaModel, root: ParentNode, alive: () => boolean): Promise<void> {
  if (await hasCopy(m) && alive()) showCinemaPlay(root);
}
