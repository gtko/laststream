/* Accueil et navigation du profil enfant : rangées TMDB (certification + genres jeunesse), héros sûr, pages « Tout voir ». */
import { isServerMode, kidMaxAge, kidSection } from '../data/auth';
import { kidAllows } from '../data/kid';
import { getRegion } from '../data/prefs';
import { makeCtx, rowById } from '../data/rows';
import type { RowDef } from '../data/rows';
import { userStore } from '../data/userStore';
import { getDetail } from './catalog';
import { HERO_MAX, heroCarousel } from './hero';
import { resolveHomeRow } from './registry.js';
import { continueSection } from './home.js';
import { brand } from './fragments';
import { topActionsHTML } from './topnav';
import { esc } from './util';
import { t } from '../i18n';
import type { Json } from '../data/lt';

/** Mise en avant : titres jeunesse autorisés qui ont une bande-annonce, pris à tour de rôle dans chaque rangée. */
async function pickKidHeroes(pool: Json[]) {
  const cands = pool.filter((it, i) => it.backdropPath && pool.findIndex((x) => x.key === it.key) === i).slice(0, 12);
  const details = await Promise.all(cands.map((it) => getDetail(it).catch(() => null)));
  return cands.filter((_, n) => details[n] && kidAllows(details[n].cert, kidMaxAge() as number) && details[n].trailer).slice(0, HERO_MAX);
}

/** Badge des diapositives du profil enfant. */
export const kidHeroLabel = () => t('Pour toi, {name}', { name: userStore.currentProfile().name });

export async function loadKidsHome() {
  const ctx = makeCtx(getRegion().code, kidMaxAge());
  const ids = ['famille', 'dessins', 'nouveautes'].filter((id) => kidSection((rowById(id) as RowDef).section as string));
  const settled = await Promise.allSettled(ids.map((id) => resolveHomeRow(rowById(id) as RowDef, 1, ctx)));
  if (ids.length && settled.every((s) => s.status === 'rejected')) throw new Error(t('catalogue indisponible'));
  const lists = settled.map((s) => (s.status === 'fulfilled' && s.value ? s.value.items.slice(0, 4) : []));
  const pool: Json[] = []; // entrelacé (1er de chaque rangée, puis 2e…) : films, dessins animés et nouveautés alternent
  for (let k = 0; k < 4; k++) lists.forEach((l) => { if (l[k]) pool.push(l[k]); });
  const heroes = await pickKidHeroes(pool);
  return { kids: true, heroes, rows: {} };
}

// ---------- Vue ----------
export function headerKids() {
  const links = ([['dessins', t('Dessins animés')], ['famille', t('Films')], ['jeunesse-series', t('Séries')]] as [string, string][]).filter(([id]) => kidSection(id === 'jeunesse-series' ? 'series' : id))
    .map(([id, label]) => '<a href="#' + id + '" data-scroll="' + id + '">' + label + '</a>').join('');
  return '<header class="topbar">' + brand() + '<nav class="nav" aria-label="' + t('Principale') + '">' +
    '<a href="#/" data-noop class="is-current" aria-current="page">' + t('Accueil') + '</a>' + links +
    (kidSection('tv') ? '<a href="#/tv-live" data-tvlive>' + t('TV jeunesse') + '</a>' : '') +
    '<a href="#/library" data-libnav>' + t('Mes favoris') + '</a></nav>' +
    topActionsHTML({ kid: true, server: isServerMode() }) + '</header>';
}

export function viewKids(d: { heroes: Json[] }) {
  const name = userStore.currentProfile().name;
  return '<main id="main" class="page-a page-kids">' + headerKids() + heroCarousel(d.heroes, kidHeroLabel()) +
    '<div class="rows"><h1 class="kid-hello">' + t('Salut {name} !', { name: esc(name) }) + '</h1>' +
    '<div id="cont-slot">' + continueSection() + '</div>' + '<div id="later-slot"></div>' + '<div id="lib-slot"></div>' +
    '<div id="reg-slot"></div><div id="live-slot"></div></div></main>';
}
