import '../styles/homeScenes.css';
import { isKidProfile } from '../data/auth';
import { DAILY_COUNT, SCENES, dailyPick, dayKey, resolveScene, sceneLine, seenScenes, type SceneFilm } from '../data/scenes';
import { userStore } from '../data/userStore';
import { IMG } from './constants';
import { settleBlock } from './homeGhost';
import { esc } from './util';
import { getLocale, t } from '../i18n';

const AHEAD = '0px 0px 1400px 0px';

const seed = (now: number): string => dayKey(now) + ':' + (userStore.currentProfile().id || 'local');

export async function homeSceneFilms(now = Date.now()): Promise<SceneFilm[]> {
  const defs = dailyPick(SCENES, seed(now), seenScenes(now), DAILY_COUNT);
  const list = await Promise.all(defs.map((d) => resolveScene(d).catch(() => null)));
  return list.filter((f): f is SceneFilm => !!f);
}

function cardHTML(f: SceneFilm, big: boolean): string {
  const quote = sceneLine(f.def, getLocale());
  const img = IMG(big ? 'w1280' : 'w780', f.backdropPath);
  return '<a class="hsc-card' + (big ? ' is-big' : '') + '" href="#/scenes/' + esc(f.def.id) + '" data-go aria-label="' + esc('« ' + quote + ' », ' + f.title) + '">' +
    (img ? '<img src="' + esc(img) + '" alt="" loading="lazy" decoding="async">' : '') + '<span class="hsc-shade" aria-hidden="true"></span>' +
    '<span class="hsc-in">' + (big ? '<span class="hsc-kick">' + t('La scène du jour') + '</span>' : '') +
    '<q class="hsc-q">' + esc(quote) + '</q><span class="hsc-t">' + esc(f.title) + (f.year ? ' · ' + esc(f.year) : '') + '</span>' +
    (big ? '<span class="btn btn-primary hsc-cta">' + t('Voir la scène') + '</span>' : '') + '</span></a>';
}

export function homeScenesHTML(films: readonly SceneFilm[]): string {
  if (!films.length) return '';
  return '<section class="row-section hsc" id="scenes-cultes" aria-labelledby="h-scenes-cultes">' +
    '<h2 class="row-title" id="h-scenes-cultes">' + t('Scènes cultes du jour') +
    '<a class="row-link" href="#/scenes" data-go>' + t('Tout voir') + '</a></h2>' +
    '<p class="hsc-lead">' + t('Une réplique, une minute, et l’envie de voir le film.') + '</p>' +
    '<div class="row hsc-track" data-nav>' + films.map((f, i) => cardHTML(f, i === 0)).join('') + '</div></section>';
}

async function render(slot: HTMLElement): Promise<void> {
  const films = await homeSceneFilms();
  if (!slot.isConnected) return;
  // eslint-disable-next-line laststream/no-html-sink
  slot.innerHTML = homeScenesHTML(films);
}

export function mountHomeScenes(): void {
  const slot = document.getElementById('scenes-slot');
  if (!slot || isKidProfile()) return;
  if (!('IntersectionObserver' in window)) { void render(slot).catch(() => undefined).finally(() => settleBlock('scenes')); return; }
  const io = new IntersectionObserver((entries) => {
    if (!entries.some((e) => e.isIntersecting)) return;
    io.disconnect();
    void render(slot).catch(() => undefined).finally(() => settleBlock('scenes'));
  }, { rootMargin: AHEAD });
  io.observe(slot);
}
