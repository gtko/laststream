/* Espace « Streaming » (barre du haut, flag « youtube-twitch ») : les chaînes YouTube et Twitch suivies, présentées comme
 * une télé. Onglets : Pour toi (#/streaming), En direct (/live), Vidéos (/videos), Mes chaînes (#/chaines, page.js),
 * À regarder plus tard (/plus-tard). « Pour toi » et « En direct » montrent aussi les prochaines diffusions (upcoming.ts). Tout se lit dans les lecteurs officiels (page.js) : aucun relais serveur. */
import { avatarHTML, laterCardHTML, liveCardHTML, paintAvatars, videoCardHTML } from './cards.js';
import { getChannels, getLaterVideos, loadAvatars, loadChannels, loadFeed, loadUpcoming, onChannelsChange } from '../../data/channels';
import { upcomingGridHTML, upcomingRowHTML, withoutUpcoming } from './upcoming';
import { intlLocale, t as tr } from '../../i18n';
import { detailEl } from '../dom.js';
import { topBar } from '../fragments.js';
import { streamingTabsHTML } from '../hubTabs.js';
import { ICON } from '../icons';
import { MoreVideos, VideoPager } from './moreVideos';
import { state } from '../state.js';
import { esc } from '../util.js';

const TITLES = { 'pour-toi': () => tr('Streaming'), live: () => tr('En direct'), videos: () => tr('Vidéos'), 'plus-tard': () => tr('À regarder plus tard') };
/** @param {number} n */
const fmtCount = (n) => new Intl.NumberFormat(intlLocale(), { notation: n >= 10000 ? 'compact' : 'standard', maximumFractionDigits: 1 }).format(n);

/**
 * Depuis combien de temps un live a démarré : « depuis 2 h 14 ».
 * @param {string} iso
 */
function since(iso) {
  const min = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60e3));
  if (!Number.isFinite(min)) return '';
  return min < 60 ? tr('depuis {m} min', { m: min }) : tr('depuis {h} h {m}', { h: Math.floor(min / 60), m: String(min % 60).padStart(2, '0') });
}

/** Live mis en avant : le plus regardé de tes streamers. */
function heroHTML(l) {
  const meta = [l.game, tr('{n} spectateurs', { n: fmtCount(l.viewers) }), l.startedAt ? since(l.startedAt) : ''].filter(Boolean).join(' · ');
  return '<section class="st-hero" aria-labelledby="st-h1"><a class="st-hero-media" href="#/live/tw/' + esc(l.login) + '" data-go tabindex="-1" aria-hidden="true">' +
    (l.thumb ? '<img src="' + esc(l.thumb) + '" alt="" decoding="async" fetchpriority="high">' : '') +
    '<span class="ch-badge is-live">' + tr('EN DIRECT') + '</span><span class="ch-badge is-src">Twitch</span></a>' +
    '<div class="st-hero-body"><div class="st-who">' + avatarHTML(l.login, l.channel, 'ch-ava st-ava') + '<div><strong>' + esc(l.channel) + '</strong><span>' + esc(meta) + '</span></div></div>' +
    '<h1 class="st-hero-title" id="st-h1" tabindex="-1">' + esc(l.title || l.channel) + '</h1>' +
    '<div class="st-actions" data-nav><a class="btn btn-primary btn-pill" href="#/live/tw/' + esc(l.login) + '" data-go>' + ICON.play + '<span>' + tr('Regarder le live') + '</span></a>' +
    '<a class="btn btn-ghost btn-pill" href="#/chaines/tv" data-go>' + tr('Lancer le mode TV') + '</a></div>' +
    '<p class="st-hint">' + tr('Le chat officiel s’affiche à côté du live : touche C pour le masquer.') + '</p></div></section>';
}

/**
 * @param {string} title
 * @param {string} [lead]
 */
const headHTML = (title, lead) => '<header class="st-head"><h1 class="st-h1" id="st-h1" tabindex="-1">' + esc(title) + '</h1>' + (lead ? '<p class="st-lead">' + esc(lead) + '</p>' : '') + '</header>';

/** Tes chaînes : une pastille par chaîne, anneau rouge et lien vers le live quand elle est en direct. */
function avatarsHTML(feed) {
  const list = getChannels();
  if (!list.length) return '';
  const live = new Map(feed.lives.map((l) => [l.login, l]));
  const sorted = list.slice().sort((a, b) => Number(live.has(b.id)) - Number(live.has(a.id)));
  return '<section class="st-sec" aria-labelledby="st-ch-h"><h2 class="st-small" id="st-ch-h">' + tr('Tes chaînes') + '</h2><div class="st-avas" data-nav>' +
    sorted.map((c) => {
      const on = c.p === 'tw' && live.has(c.id);
      const inner = '<span class="st-ring' + (on ? ' is-live' : '') + '">' + avatarHTML(c.id, c.n, 'ch-ava st-ava-lg') + '</span><span class="st-ava-n">' + esc(c.n) + '</span>';
      return on
        ? '<a class="st-ava-b" href="#/live/tw/' + esc(c.id) + '" data-go aria-label="' + esc(tr('{name} est en direct', { name: c.n })) + '">' + inner + '</a>'
        : '<span class="st-ava-b">' + inner + '</span>';
    }).join('') +
    '<a class="st-ava-b st-add" href="#/chaines" data-hubtab><span class="st-ring"><span class="ch-ava st-ava-lg st-plus">' + ICON.plus + '</span></span><span class="st-ava-n">' + tr('Ajouter') + '</span></a></div></section>';
}

const rowHTML = (id, title, body, extra = '') => '<section class="row-section st-row" aria-labelledby="' + id + '"><div class="ch-head"><h2 class="row-title" id="' + id + '">' + title + '</h2>' + extra + '</div>' +
  '<div class="ch-row" data-nav>' + body + '</div></section>';
const gridHTML = (id, title, body) => '<section class="st-sec" aria-labelledby="' + id + '"><h2 class="row-title" id="' + id + '">' + title + '</h2><div class="st-grid" data-nav>' + body + '</div></section>';

/** Mode TV : les chaînes thématiques qui s'enchaînent (voir tvChannels dans page.js). */
function tvBlockHTML(themes) {
  if (!themes.length) return '';
  return '<section class="st-tv" aria-labelledby="st-tv-h"><div class="st-tv-top"><div><h2 id="st-tv-h">' + tr('Mode TV : zappe entre tes créateurs') + '</h2>' +
    '<p>' + tr('Des chaînes qui s’enchaînent toutes seules. Haut et bas pour changer, comme à la télé.') + '</p></div>' +
    '<a class="btn btn-primary btn-pill" href="#/chaines/tv" data-go>' + tr('Lancer le mode TV') + '</a></div>' +
    '<ol class="st-tv-list">' + themes.slice(0, 6).map((t, i) => '<li><a href="#/chaines/tv" data-go><b>' + (i + 1) + '</b><strong>' + esc(t.name) + '</strong><span>' +
      esc(tr('{n} vidéos', { n: t.items.length })) + '</span></a></li>').join('') + '</ol></section>';
}

function emptyHTML() {
  return '<section class="ch-box st-empty"><h2>' + tr('Suis tes créateurs préférés') + '</h2><p class="ch-msg">' +
    tr('Ajoute des chaînes YouTube ou des streamers Twitch : leurs nouvelles vidéos et leurs lives arrivent ici, lus dans les lecteurs officiels.') + '</p>' +
    '<a class="btn btn-primary" href="#/chaines" data-hubtab>' + tr('Ajouter des chaînes') + '</a></section>';
}

/**
 * Onglet Vidéos : la grille, puis la ligne du bas où arrivent les vidéos plus anciennes (moreVideos.ts).
 * @param {import('../../data/channels').FeedVideo[]} list
 */
const videosHTML = (list) => headHTML(TITLES.videos()) +
  (list.length ? '<div class="st-grid st-pad st-grid-videos" data-nav>' + list.map((v) => videoCardHTML(v)).join('') + '</div>' : '<p class="row-msg st-pad">' + tr('Pas de nouvelle vidéo pour le moment.') + '</p>') +
  '<p class="row-msg st-pad st-more" role="status" aria-live="polite"></p>';

/**
 * Onglet « Pour toi » : live à la une, tes chaînes, lives, prochaines diffusions, nouvelles vidéos, mode TV, plus tard.
 * @param {import('../../data/channels').Feed} feed
 * @param {{ name: string, items: unknown[] }[]} themes
 * @param {import('../../data/channels').UpcomingItem[] | null} up prochaines diffusions (null tant qu'elles n'ont pas répondu)
 */
function pourToiHTML(feed, themes, up) {
  const later = getLaterVideos();
  const fresh = withoutUpcoming(feed.videos, up);
  const lives = feed.lives.slice().sort((a, b) => b.viewers - a.viewers);
  const top = lives[0];
  return (top ? heroHTML(top) : headHTML(tr('Streaming'), tr('Les nouvelles vidéos et les lives de tes chaînes YouTube et Twitch.'))) +
    avatarsHTML(feed) +
    (lives.length > 1 ? rowHTML('st-live-h', '<span class="ch-dot" aria-hidden="true"></span> ' + tr('En direct maintenant'), lives.slice(1).map(liveCardHTML).join('')) : '') +
    upcomingRowHTML(up) +
    (fresh.length ? gridHTML('st-new-h', tr('Nouvelles vidéos de tes chaînes'), fresh.slice(0, 12).map((v) => videoCardHTML(v)).join('')) : '') +
    tvBlockHTML(themes) +
    (later.length ? rowHTML('st-later-h', tr('À regarder plus tard'), later.map(laterCardHTML).join(''), '<a class="row-link" href="#/streaming/plus-tard" data-hubtab>' + tr('Tout voir') + '</a>') : '');
}

/**
 * @param {{ videos?: import('../../data/channels').FeedVideo[] | null, up?: import('../../data/channels').UpcomingItem[] | null }} [extra]
 *   vidéos de l'onglet Vidéos (défilement infini) et prochaines diffusions (null tant qu'elles n'ont pas répondu)
 */
function bodyHTML(tab, feed, themes, extra = {}) {
  const { videos = null, up = null } = extra;
  const later = getLaterVideos();
  if (tab === 'plus-tard') {
    return headHTML(TITLES[tab](), tr('Les vidéos mises de côté, aussi dans Ma liste.')) +
      (later.length ? '<div class="st-grid st-pad" data-nav>' + later.map(laterCardHTML).join('') + '</div>' : '<p class="row-msg st-pad">' + tr('Aucune vidéo mise de côté : touche l’horloge d’une vidéo pour la garder ici.') + '</p>');
  }
  if (!getChannels().length) return headHTML(TITLES[tab]()) + '<div class="st-pad">' + emptyHTML() + '</div>';
  if (!feed) return headHTML(TITLES[tab]()) + '<p class="row-msg st-pad" role="status">' + tr('Chargement de tes chaînes…') + '</p>';
  if (tab === 'live') {
    return headHTML(TITLES[tab](), feed.twitch ? '' : tr('Les lives Twitch ne sont pas disponibles sur ce serveur pour le moment.')) +
      (feed.lives.length ? '<div class="st-grid st-pad st-grid-live" data-nav>' + feed.lives.map(liveCardHTML).join('') + '</div>' : '<p class="row-msg st-pad">' + tr('Aucune de tes chaînes n’est en direct pour le moment.') + '</p>') +
      upcomingGridHTML(up);
  }
  if (tab === 'videos') return videosHTML(videos ?? feed.videos);
  return pourToiHTML(feed, themes, up);
}

/**
 * Affiche un onglet de l'espace Streaming. `tvChannels` vient de page.js (chaînes du mode TV) ; renvoie la fonction de nettoyage.
 */
export function showStreaming(tab, tvChannels) {
  const id = TITLES[tab] ? tab : 'pour-toi';
  state.kind = 'streaming';
  document.title = TITLES[id]() + ' · Laststream';
  let feed = null;
  /** @type {import('../../data/channels').UpcomingItem[] | null} */
  let up = null;
  let token = 0;
  /** @type {MoreVideos | null} */
  let more = null;
  /** @param {import('../../data/channels').Feed} f */
  const setMore = (f) => {
    more?.stop();
    more = id === 'videos' ? new MoreVideos(new VideoPager(f.videos), { root: detailEl, card: (v) => videoCardHTML(v), repaint: () => paint(false) }) : null;
  };
  const paint = (focus) => {
    // eslint-disable-next-line laststream/no-html-sink -- contenu échappé par esc() (cards.js, ce fichier)
    detailEl.innerHTML = topBar(false, streamingTabsHTML(id)) + '<article class="st-page" aria-labelledby="st-h1">' + bodyHTML(id, feed, feed ? tvChannels(feed) : [], { videos: more ? more.videos : null, up }) + '</article>';
    if (focus) detailEl.querySelector('#st-h1')?.focus({ preventScroll: true });
    more?.attach();
  };
  const refresh = (force) => {
    const mine = ++token;
    if (!getChannels().length) { feed = null; up = null; more?.stop(); more = null; paint(false); return; }
    // Prochaines diffusions : à part, pour ne pas retarder les vidéos et les lives (pages vidéo et plannings plus lents).
    if (id === 'pour-toi' || id === 'live') {
      loadUpcoming().then((items) => { if (mine === token && detailEl.querySelector('.st-page')) { up = items; if (feed) paint(false); } }, () => undefined);
    }
    if (!getChannels().length) { feed = null; more?.stop(); more = null; paint(false); return; }
    loadFeed(force).then((f) => { if (mine === token && detailEl.querySelector('.st-page')) { feed = f; setMore(f); paint(false); } }, () => {
      if (mine === token && detailEl.querySelector('.st-page') && !feed) { feed = { videos: [], lives: [], names: {}, twitch: false, partial: true }; setMore(feed); paint(false); }
    });
  };
  paint(true);
  void loadChannels().then(() => {
    refresh(false);
    // Images des chaînes : demandées une fois, ajoutées aux pastilles déjà affichées.
    void loadAvatars().then((got) => { if (got && detailEl.querySelector('.st-page')) paintAvatars(detailEl); });
  });
  const unsub = onChannelsChange(() => refresh(true));
  return () => { token++; unsub(); more?.stop(); };
}
