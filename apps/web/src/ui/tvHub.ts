/* Espace TV (barre du haut : « TV », ex-« Direct ») : accueil façon télé connectée et soirée complète. Chargé à la demande.
 *  - #/tele      : à la une en ce moment, zapping par numéro, ce qui passe sur chaque chaîne, tes favoris, ce soir,
 *                  replay gratuit des chaînes (liens officiels, aucun relais), émissions du moment ;
 *  - #/tele/soir : la soirée chaîne par chaîne (première partie, puis la suite).
 * Le guide (#/tv-live), les émissions (#/emissions) et le guide des favoris (#/tele/chaines) restent dans tv.js et shows.js.
 * Données : guide des chaînes principales (loadGuide, partagé avec les rangées d'accueil) et émissions (loadShows). */
import './tvHub.css';
import { isKidProfile } from '../data/auth';
import { type Airing, type EpgProgram, type GuideChannel, hhmm, localDate, matchKnown, primeTime, progressPct } from '../data/shows';
import { type Guide, type ShowEntry, loadGuide, loadShows } from '../data/showsApi';
import { intlLocale, t as tr } from '../i18n';
import { IMG } from './constants.js';
import { detailEl } from './dom.js';
import { teardownFiche } from './fiche.js';
import { svcError, topBar } from './fragments.js';
import { tvTabsHTML } from './hubTabs';
import { ICON } from './icons';
import { fetchProviders, type Providers } from './providers';
import { favoriteAirings, showCard, tonightTile } from './shows.js';
import { state } from './state.js';
import { playerEl } from './tv.js';
import { startLivePreview, stopLivePreview } from './tvLivePreview.js';
import { fallbackHTML } from './typo';
import { esc, fmtMin } from './util';

const root = detailEl as HTMLElement;
/** Chaîne du guide, son programme en cours et le suivant. */
export interface NowItem { channel: GuideChannel; cur: EpgProgram; next: EpgProgram | null }
type Provider = Providers['free'][number];
interface ReplayItem { s: ShowEntry; free: Provider }

const nowSec = () => Math.floor(Date.now() / 1000);
/** Barres de progression relues chaque minute tant que la page est affichée. */
let tick: number | undefined;

export function teardownTvHub() {
  clearInterval(tick);
  tick = undefined;
  stopLivePreview();
}

/** Aperçu vivant de la chaîne à la une (relancé après la fermeture du lecteur plein écran). */
function heroPreview(page: Element, guide: Guide) {
  const box = page.querySelector('.tvh-hero-media[data-live]');
  if (!(box instanceof HTMLElement) || !(playerEl as HTMLElement).hidden) return;
  const id = box.getAttribute('data-live') || '';
  startLivePreview(box, id, guide.catalog.get(id));
}

/** Image du guide : seulement une adresse web (le guide peut en fournir de relatives ou vides). */
const guideImg = (u: string | undefined): string => (/^https?:\/\//.test(u || '') ? (u as string) : '');

/** Programme en cours et suivant de chaque chaîne du guide (chaînes sans programme en cours écartées). */
export function nowOnChannels(guide: Pick<Guide, 'programs' | 'channels'>, now: number): NowItem[] {
  const byCh = new Map<string, EpgProgram[]>();
  guide.programs.forEach((p) => {
    const l = byCh.get(p.channelId);
    if (l) l.push(p); else byCh.set(p.channelId, [p]);
  });
  const out: NowItem[] = [];
  guide.channels.forEach((channel) => {
    const progs = (byCh.get(channel.epgId) || []).sort((a, b) => a.start - b.start);
    const cur = progs.find((p) => p.start <= now && now < p.stop);
    if (!cur) return;
    const next = progs.find((p) => p.start >= cur.stop) || null;
    out.push({ channel, cur, next });
  });
  return out;
}

/** Programme mis en avant : un film, une série ou un divertissement avec image et au moins 20 min à voir, sur les premiers numéros. */
export function pickHero(items: readonly NowItem[], now: number): NowItem | null {
  const left = (x: NowItem) => x.cur.stop - now;
  const good = (x: NowItem) => !!x.channel.playId && left(x) >= 20 * 60 && !!guideImg(x.cur.icon);
  const rich = /film|s[ée]rie|t[ée]l[ée]film|divertissement|jeu|sport/i;
  return items.find((x) => good(x) && rich.test(x.cur.category || '') && (x.channel.num ?? 99) <= 9) ||
    items.find((x) => good(x) && (x.channel.num ?? 99) <= 9) || items.find(good) || items.find((x) => x.channel.playId) || null;
}

const chanHTML = (ch: GuideChannel) => '<span class="tn-chan">' + (ch.num ? '<b class="ch-num">' + esc(String(ch.num)) + '</b>' : '') +
  (ch.logo ? '<img class="tn-logo" src="' + esc(ch.logo) + '" alt="" loading="lazy" decoding="async">' : '<span class="tn-name">' + esc(ch.name) + '</span>') + '</span>';

/** Visuel d'un programme : image du guide entière sur sa copie floutée, sinon logo de la chaîne sur plaque, sinon repli typographique. */
function mediaHTML(p: EpgProgram, ch: GuideChannel) {
  const img = guideImg(p.icon);
  return (img ? '<img class="tn-blur" src="' + esc(img) + '" alt="" loading="lazy" decoding="async"><img class="tn-fit" src="' + esc(img) + '" alt="" loading="lazy" decoding="async">' : '') +
    (!img && ch.logo ? '<span class="tn-plate"><img src="' + esc(ch.logo) + '" alt="" loading="lazy" decoding="async"></span>' : '') +
    fallbackHTML({ name: p.title, type: 'tv' });
}

const barHTML = (p: Pick<EpgProgram, 'start' | 'stop'>, now: number) => '<span class="progress" aria-hidden="true" data-tvh-s="' + p.start + '" data-tvh-e="' + p.stop + '"><span style="width:' + progressPct(p, now) + '%"></span></span>';

/** Carte « en ce moment » : ce qui passe, l'avancement et la suite ; un clic lance le direct de la chaîne. */
function nowCard({ channel: ch, cur, next }: NowItem, now: number) {
  const label = tr('{name}, en direct : {title}', { name: ch.name, title: cur.title }) + (next ? tr(', ensuite : {title}', { title: next.title }) : '');
  return '<button type="button" class="card tile tile-land show-card tonight-card is-live tvh-now" data-showwatch="' + esc(ch.playId) + '" aria-label="' + esc(label) + '">' +
    '<span class="card-media' + (guideImg(cur.icon) ? '' : ' no-img') + '">' + mediaHTML(cur, ch) +
    '<span class="t-badge show-live" aria-hidden="true">' + tr('En direct') + '</span>' + barHTML(cur, now) + '</span>' +
    '<span class="tn-body" aria-hidden="true"><span class="tn-when">' + chanHTML(ch) + '<strong class="tn-time">' + hhmm(cur.start) + ' – ' + hhmm(cur.stop) + '</strong></span>' +
    '<span class="tn-title">' + esc(cur.title) + '</span>' +
    '<span class="tn-sub">' + (next ? esc(tr('Ensuite : {title}', { title: next.title })) : esc(cur.category || '')) + '</span></span></button>';
}

function heroHTML(h: NowItem | null, now: number) {
  if (!h) {
    return '<header class="tvh-head"><h1 class="tvh-h1" id="tvh-title" tabindex="-1">' + tr('TV') + '</h1>' +
      '<p class="tvh-lead">' + tr('Le guide ne donne aucun programme en cours pour le moment. Le guide TV complet reste disponible.') + '</p></header>';
  }
  const { channel: ch, cur, next } = h;
  const img = guideImg(cur.icon);
  const dur = fmtMin(Math.round((cur.stop - cur.start) / 60));
  const meta = [cur.category, dur, hhmm(cur.start) + ' – ' + hhmm(cur.stop)].filter(Boolean).join(' · ');
  return '<section class="tvh-hero" aria-labelledby="tvh-title">' +
    '<div class="tvh-hero-media' + (img ? '' : ' no-img') + '" data-live="' + esc(ch.playId) + '">' +
    (img ? '<img class="tvh-blur" src="' + esc(img) + '" alt="" decoding="async"><img class="tvh-fit" src="' + esc(img) + '" alt="" decoding="async" fetchpriority="high">'
      : ch.logo ? '<span class="tn-plate"><img src="' + esc(ch.logo) + '" alt="" decoding="async"></span>' : '') +
    '<span class="t-badge show-live">' + tr('En direct') + '</span>' +
    '<span class="tvh-hero-chan">' + chanHTML(ch) + '</span></div>' +
    '<div class="tvh-hero-body"><p class="tvh-kicker">' + tr('À la une en ce moment') + '</p>' +
    '<h1 class="tvh-hero-title" id="tvh-title" tabindex="-1">' + esc(cur.title) + '</h1>' +
    '<p class="tvh-meta">' + esc(meta) + '</p>' + barHTML(cur, now).replace('class="progress"', 'class="progress tvh-bar"') +
    '<p class="tvh-next">' + esc(tr('Fin à {stop}', { stop: hhmm(cur.stop) }) + (next ? ' · ' + tr('Ensuite : {title}', { title: next.title }) : '')) + '</p>' +
    (cur.desc ? '<p class="tvh-syn">' + esc(cur.desc) + '</p>' : '') +
    '<div class="tvh-actions" data-nav><button type="button" class="btn btn-primary btn-pill" data-showwatch="' + esc(ch.playId) + '">' + ICON.play + '<span>' + tr('Regarder en direct') + '</span></button>' +
    '<a class="btn btn-ghost btn-pill" href="#/tv-live" data-hubtab>' + tr('Guide TV') + '</a></div></div></section>';
}

/** Zapping : une pastille par chaîne (logo, numéro), dans l'ordre des numéros. */
function zapHTML(guide: Guide) {
  const chs = guide.channels.filter((c) => c.playId);
  if (!chs.length) return '';
  return '<section class="tvh-sec" aria-labelledby="tvh-zap-h"><h2 class="tvh-small" id="tvh-zap-h">' + tr('Zapper') + '</h2>' +
    '<div class="tvh-zap" data-nav>' + chs.map((c) => '<button type="button" class="tvh-chip" data-showwatch="' + esc(c.playId) + '" aria-label="' + esc(tr('Regarder {name}', { name: c.name })) + '" data-tip="' + esc(c.name) + '">' +
      (c.logo ? '<img src="' + esc(c.logo) + '" alt="" loading="lazy" decoding="async">' : '<span class="tvh-chip-n">' + esc(c.name) + '</span>') +
      (c.num ? '<b>' + esc(String(c.num)) + '</b>' : '') + '</button>').join('') + '</div></section>';
}

/** Rangée titrée de l'accueil TV ; `link` : adresse et libellé du lien « Tout voir ». */
const sectionHTML = (...[id, title, link, body, hint = '']: [id: string, title: string, link: [string, string] | null, body: string, hint?: string]) => '<section class="row-section tvh-row" aria-labelledby="' + id + '"><h2 class="row-title" id="' + id + '">' + esc(title) +
  (link ? ' <a class="row-link" href="' + link[0] + '" data-hubtab>' + esc(link[1]) + '</a>' : '') + '</h2>' + (hint ? '<p class="row-hint">' + esc(hint) + '</p>' : '') +
  '<div class="row" data-nav>' + body + '</div></section>';

/** Section en galerie (grille qui passe à la ligne) plutôt qu'en rangée qui défile. */
const gallerySectionHTML = (id: string, title: string, link: [string, string] | null, body: string) => sectionHTML(id, title, link, body)
  .replace('class="row-section tvh-row"', 'class="row-section tvh-row tvh-gal"').replace('<div class="row" data-nav>', '<div class="tvh-grid" data-nav>');

/** Soirée : `late` après 23 h (celle du lendemain). */
const eveningDate = (now: number) => {
  const late = new Date(now * 1000).getHours() >= 23;
  return { late, date: localDate(late ? now + 86400 : now) };
};

/** Émissions vues à la télé et disponibles gratuitement en replay sur le site de la chaîne (fournisseurs « gratuit » de TMDB). */
async function replayItems(shows: readonly ShowEntry[]): Promise<ReplayItem[]> {
  const tmdb = shows.filter((s) => !s.epg && typeof s.id === 'number').slice(0, 18);
  const prs = await Promise.all(tmdb.map((s) => fetchProviders('tv', s.id).catch(() => null)));
  return tmdb.map((s, i) => ({ s, free: prs[i]?.free[0] })).filter((x): x is ReplayItem => !!x.free).slice(0, 12);
}

function replayCard({ s, free }: ReplayItem) {
  // Image de l'émission en paysage (fond TMDB), sinon son affiche ; le logo du service reste une petite pastille.
  const src = s.backdrop ? IMG('w780', s.backdrop) : s.poster ? IMG('w342', s.poster) : '';
  const sub = tr('Replay sur {name}', { name: free.name });
  return '<button type="button" class="card tile tile-land show-card tvh-replay" data-showopen="' + esc(String(s.id)) + '" aria-label="' + esc(s.name + ', ' + sub) + '">' +
    '<span class="card-media' + (src ? '' : ' no-img') + (s.backdrop ? '' : ' is-poster') + '">' +
    (src ? (s.backdrop ? '' : '<img class="tn-blur" src="' + esc(src) + '" alt="" loading="lazy" decoding="async">') + '<img class="tvh-rep-img" src="' + esc(src) + '" alt="" loading="lazy" decoding="async">' : '') +
    fallbackHTML({ name: s.name, type: 'tv' }) + '<span class="t-badge tvh-replay-b" aria-hidden="true">' + tr('Replay') + '</span>' +
    (free.logo ? '<span class="tvh-prov"><img src="' + esc(free.logo) + '" alt="" loading="lazy" decoding="async"></span>' : '') + '</span>' +
    '<span class="card-title" aria-hidden="true">' + esc(s.name) + '</span><span class="card-meta" aria-hidden="true">' + esc(sub) + '</span></button>';
}

/** Barres de progression : avancement recalculé, programme terminé = rechargement de la page (la suite prend sa place). */
function startTick(page: Element, guide: Guide) {
  clearInterval(tick);
  tick = window.setInterval(() => {
    if (!page.isConnected) { teardownTvHub(); return; }
    const now = nowSec();
    let ended = false;
    page.querySelectorAll('[data-tvh-s]').forEach((el) => {
      const p = { start: Number(el.getAttribute('data-tvh-s')), stop: Number(el.getAttribute('data-tvh-e')) };
      if (now >= p.stop) ended = true;
      const bar = el.firstElementChild;
      if (bar instanceof HTMLElement) bar.style.width = progressPct(p, now) + '%';
    });
    if (ended && document.visibilityState === 'visible' && (playerEl as HTMLElement).hidden) void showTvHome(true);
    else heroPreview(page, guide);
  }, 60_000);
}

function loadingHTML(tab: string) {
  return topBar(false, tvTabsHTML(tab)) + '<article class="tvh" aria-busy="true"><div class="tvh-sk"><span class="sk sk-title"></span><div class="row">' + '<span class="sk sk-card"></span>'.repeat(5) + '</div></div></article>';
}

/** Accueil de l'espace TV (#/tele). `quiet` : rafraîchissement sur place (pas de squelette ni de focus). */
export async function showTvHome(quiet = false) {
  teardownFiche();
  const token = state.token;
  state.kind = 'tele';
  document.title = tr('TV · Laststream');
  // eslint-disable-next-line laststream/no-html-sink -- contenu échappé par esc() (ce fichier, shows.js, fragments.js)
  if (!quiet) root.innerHTML = loadingHTML('direct');
  let guide: Guide;
  try { guide = await loadGuide(); } catch (_) {
    // eslint-disable-next-line laststream/no-html-sink -- contenu échappé par esc() (ce fichier, shows.js, fragments.js)
    if (token === state.token) root.innerHTML = svcError(tr('La TV n’a pas pu être chargée.'));
    return;
  }
  if (token !== state.token) return;
  const now = nowSec();
  const items = nowOnChannels(guide, now).filter((x) => x.channel.playId);
  const hero = pickHero(items, now);
  const { late, date } = eveningDate(now);
  const prime = primeTime(guide.programs, guide.channelOf, date);
  const scrollY = window.scrollY;
  // eslint-disable-next-line laststream/no-html-sink -- contenu échappé par esc() (ce fichier, shows.js, fragments.js)
  root.innerHTML = topBar(false, tvTabsHTML('direct')) + '<article class="tvh" aria-labelledby="tvh-title">' + heroHTML(hero, now) + zapHTML(guide) +
    (items.length ? gallerySectionHTML('tvh-now-h', tr('En direct maintenant'), ['#/tv-live', tr('Guide TV complet')], items.map((x) => nowCard(x, now)).join('')) : '') +
    '<div id="tvh-favs"></div>' +
    (prime.length ? sectionHTML('tvh-soir-h', late ? tr('Demain soir à la TV') : tr('Ce soir à la TV'), ['#/tele/soir', tr('Toute la soirée')], prime.slice(0, 16).map((a) => tonightTile(a, null, now)).join('')) : '') +
    '<div id="tvh-replay"></div><div id="tvh-shows"></div></article>';
  const page = root.querySelector('.tvh');
  if (quiet) window.scrollTo(0, scrollY);
  else { const h1 = root.querySelector<HTMLElement>('#tvh-title'); if (h1) h1.focus({ preventScroll: true }); }
  if (page) {
    startTick(page, guide);
    heroPreview(page, guide);
    // Le lecteur plein écran prend la main : un seul flux ouvert à la fois.
    page.addEventListener('click', (e) => { if (e.target instanceof Element && e.target.closest('[data-showwatch]')) stopLivePreview(); }, true);
  }
  void fillExtras(token, now);
}

/** Rangées qui demandent d'autres appels : favoris (guide de ces chaînes), replay (fournisseurs TMDB), émissions. */
async function fillExtras(token: number, now: number) {
  const [favs, listed] = await Promise.all([favoriteAirings(now).catch(() => []), loadShows().catch(() => null)]);
  if (token !== state.token) return;
  const known = listed ? listed.shows.filter((s) => !s.epg) : [];
  const favSlot = document.getElementById('tvh-favs');
  // eslint-disable-next-line laststream/no-html-sink -- contenu échappé par esc() (tonightTile, sectionHTML)
  if (favSlot && favs.length) favSlot.innerHTML = sectionHTML('tvh-fav-h', tr('Tes chaînes favorites'), ['#/tele/chaines', tr('Gérer')], favs.map((a) => tonightTile(a, matchKnown(a.title, known), now, new Set(), true)).join(''));
  if (!listed) return;
  const showsSlot = document.getElementById('tvh-shows');
  // eslint-disable-next-line laststream/no-html-sink -- contenu échappé par esc() (showCard, sectionHTML)
  if (showsSlot && listed.shows.length) showsSlot.innerHTML = sectionHTML('tvh-shows-h', tr('Émissions du moment'), ['#/emissions', tr('Toutes les émissions')], listed.shows.slice(0, 16).map((s) => showCard(s, now)).join(''));
  const rep = await replayItems(listed.shows).catch(() => []);
  const repSlot = document.getElementById('tvh-replay');
  if (token !== state.token || !repSlot || !rep.length) return;
  // eslint-disable-next-line laststream/no-html-sink -- contenu échappé par esc() (replayCard, sectionHTML)
  repSlot.innerHTML = sectionHTML('tvh-rep-h', tr('Rattrape en replay'), ['#/emissions', tr('Tout le replay')], rep.map(replayCard).join(''),
    tr('Gratuit, sur le site ou l’application de la chaîne.'));
}

/** Suite de la soirée : le premier programme de chaque chaîne qui commence après la première partie, avant 0 h 45. */
export function secondPart(guide: Pick<Guide, 'programs' | 'channels'>, prime: ReadonlyArray<Pick<Airing, 'channel' | 'stop'>>, date: string): Airing[] {
  const [y = 0, m = 1, d = 1] = date.split('-').map(Number);
  const end = new Date(y, m - 1, d + 1, 0, 45).getTime() / 1000;
  const firstStop = new Map(prime.map((a) => [a.channel.epgId, a.stop]));
  const out: Airing[] = [];
  guide.channels.forEach((channel) => {
    const after = firstStop.get(channel.epgId);
    if (after == null) return;
    const p = guide.programs.filter((x) => x.channelId === channel.epgId && x.start >= after - 60 && x.start < end && x.stop - x.start >= 15 * 60)
      .sort((a, b) => a.start - b.start)[0];
    if (p) out.push({ channel, start: p.start, stop: p.stop, title: p.title, desc: p.desc ?? '', icon: p.icon ?? '', category: p.category ?? '' });
  });
  return out;
}

/** Soirée complète (#/tele/soir). */
export async function showTonight() {
  teardownFiche();
  teardownTvHub();
  const token = state.token;
  state.kind = 'tele';
  document.title = tr('Ce soir à la TV · Laststream');
  // eslint-disable-next-line laststream/no-html-sink -- contenu échappé par esc() (ce fichier, shows.js, fragments.js)
  root.innerHTML = loadingHTML('soir');
  let guide: Guide;
  let listed: Awaited<ReturnType<typeof loadShows>> | null = null;
  try { [guide, listed] = await Promise.all([loadGuide(), loadShows().catch(() => null)]); } catch (_) {
    // eslint-disable-next-line laststream/no-html-sink -- contenu échappé par esc() (ce fichier, shows.js, fragments.js)
    if (token === state.token) root.innerHTML = svcError(tr('Le programme du soir n’a pas pu être chargé.'));
    return;
  }
  if (token !== state.token) return;
  const now = nowSec();
  const { late, date } = eveningDate(now);
  const prime = primeTime(guide.programs, guide.channelOf, date);
  const later = secondPart(guide, prime, date);
  const known = listed ? listed.shows.filter((s) => !s.epg) : [];
  const epgIds = new Set(listed ? listed.shows.filter((s) => s.epg).map((s) => s.id) : []);
  const grid = (list: readonly Airing[]) => '<div class="tvh-grid" data-nav>' + list.map((a) => tonightTile(a, matchKnown(a.title, known), now, epgIds)).join('') + '</div>';
  const title = late ? tr('Demain soir') : tr('Ce soir');
  // eslint-disable-next-line laststream/no-html-sink -- contenu échappé par esc() (ce fichier, shows.js, fragments.js)
  root.innerHTML = topBar(false, tvTabsHTML('soir')) + '<article class="tvh" aria-labelledby="tvh-title">' +
    '<header class="tvh-head"><p class="tvh-kicker">' + esc(new Date(date + 'T12:00:00').toLocaleDateString(intlLocale(), { weekday: 'long', day: 'numeric', month: 'long' })) + '</p>' +
    '<h1 class="tvh-h1" id="tvh-title" tabindex="-1">' + esc(title) + '</h1></header>' +
    (prime.length
      ? '<section class="tvh-sec" aria-labelledby="tvh-p1"><h2 class="tvh-h2" id="tvh-p1">' + tr('Première partie de soirée') + '</h2>' + grid(prime) + '</section>' +
        (later.length ? '<section class="tvh-sec" aria-labelledby="tvh-p2"><h2 class="tvh-h2" id="tvh-p2">' + tr('Deuxième partie de soirée') + '</h2>' + grid(later) + '</section>' : '')
      : '<p class="row-msg">' + tr('Le guide ne donne pas encore le programme de la soirée.') + '</p>') + '</article>';
  const h1 = root.querySelector<HTMLElement>('#tvh-title');
  if (h1) h1.focus({ preventScroll: true });
  if (isKidProfile()) return;
  const page = root.querySelector('.tvh');
  if (page) startTick(page, guide);
}

/** Adresse du routeur (#/tele, #/tele/soir) vers la vue qui lui correspond. */
export function showRoute(view: string) {
  if (view === 'soir') void showTonight();
  else void showTvHome();
}

// Live : une liste de favoris modifiée recharge l'accueil TV s'il est affiché (la rangée des favoris suit).
window.addEventListener('ls:tv-favs', () => {
  if (state.kind === 'tele' && document.getElementById('tvh-favs')) void showTvHome(true);
});
