import { tmdb } from '../data/lt';
import { userStore } from '../data/userStore';
import { IMG } from './constants';
import { state } from './state';

interface PosterItem { key: string; type: string; id: string | number; poster?: string; posterPath?: string; backdropPath?: string; noImage?: boolean }
interface PosterFound { poster: string; backdrop: string }

const done = new Map<string, Promise<PosterFound | null>>();
const queue: (() => Promise<void>)[] = [];
let active = 0;

function pump() {
  while (active < 2 && queue.length) {
    const job = queue.shift() as () => Promise<void>;
    active += 1;
    job().finally(() => { active -= 1; pump(); });
  }
}

function resolvePoster(it: PosterItem) {
  if (!done.has(it.key)) {
    done.set(it.key, new Promise<PosterFound | null>((resolve) => {
      queue.push(async () => {
        try {
          const raw = await tmdb(it.type + '/' + it.id);
          let poster = raw.poster_path || '';
          let backdrop = raw.backdrop_path || '';
          if (!poster) {
            const im = await tmdb(it.type + '/' + it.id + '/images', { include_image_language: 'fr,en,null' }).catch(() => null);
            poster = (im && im.posters && im.posters[0] && im.posters[0].file_path) || '';
            backdrop = backdrop || (im && im.backdrops && im.backdrops[0] && im.backdrops[0].file_path) || '';
          }
          if (!poster && it.type === 'tv') {
            const seasons = (raw.seasons || []).filter((s: { poster_path?: string }) => s.poster_path);
            poster = (seasons[0] && seasons[0].poster_path) || '';
          }
          resolve({ poster, backdrop });
        } catch (_) {
          done.delete(it.key);
          resolve(null);
        }
      });
      pump();
    }));
  }
  return done.get(it.key);
}

function paint(key: string, path: string, isBackdrop: boolean) {
  document.querySelectorAll('[data-tile="' + key + '"] .card-media').forEach((media) => {
    if (media.querySelector('img')) return;
    const alt = media.closest('.tile-land') ? '' : (state.byKey.get(key) || {}).name || '';
    media.insertAdjacentHTML('afterbegin', '<img src="' + IMG(isBackdrop ? 'w780' : 'w342', path) + '" alt="' + alt.replace(/"/g, '&quot;') + '" loading="lazy" decoding="async">'); // eslint-disable-line laststream/no-html-sink
    media.classList.remove('no-img');
  });
}

export async function posterPathFor(type: 'movie' | 'tv', id: number): Promise<string> {
  const r = await resolvePoster({ key: type + ':' + id, type, id });
  return (r && (r.poster || r.backdrop)) || '';
}

export function fillMissingPosters(items: PosterItem[]) {
  items.filter((it) => !it.poster && it.id).forEach(async (it) => {
    const r = await resolvePoster(it);
    if (r && !r.poster && !r.backdrop) it.noImage = true;
    if (!r || (!r.poster && !r.backdrop)) return;
    it.posterPath = r.poster || it.posterPath;
    it.poster = r.poster ? IMG('w342', r.poster) : it.poster;
    it.backdropPath = it.backdropPath || r.backdrop;
    paint(it.key, r.poster || r.backdrop, !r.poster);
    if (r.poster && userStore.updateLibraryPoster) userStore.updateLibraryPoster(it.key, r.poster);
  });
}
