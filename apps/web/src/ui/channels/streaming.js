/* Espace « Streaming » (barre du haut, flag « youtube-twitch ») : les chaînes YouTube et Twitch suivies, présentées comme
 * une télé. Onglets : Pour toi (#/streaming), En direct (/live), Vidéos (/videos), Mes chaînes (#/chaines, page.js),
 * À regarder plus tard (/plus-tard). Tout se lit dans les lecteurs officiels (page.js) : aucun relais serveur. */
import { avatarHTML, laterCardHTML, liveCardHTML, paintAvatars, videoCardHTML } from './cards.js';
import { browseChannels, followChannel, getChannels, getLaterVideos, loadAvatars, loadChannels, loadFeed, loadUpcoming, MAX_CHANNELS, onChannelsChange } from '../../data/channels';
import { upcomingGridHTML, upcomingRowHTML, withoutUpcoming } from './upcoming';
import { intlLocale, t as tr } from '../../i18n';
import { detailEl } from '../dom.js';
import { topBar } from '../fragments.js';
import { streamingTabsHTML } from '../hubTabs.js';
import { ICON } from '../icons';
import { MoreVideos, VideoPager } from './moreVideos';
import { state } from '../state.js';
import { esc } from '../util.js';

/** Le serveur n'a pas Twitch (secrets absents) : l'onglet En direct se tait. Retenu pour la session. */
let twitchOff = false;

/** @type {Record<string, () => string>} */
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


/**
 * État vide illustré : trois cartes vidéo fantômes en éventail, un picto en pastille, un titre, une phrase et des boutons.
 * `compact` : sans illustration, en bandeau, quand du contenu suit (lives populaires).
 * @param {{ icon: string, title: string, text: string, actions?: string, compact?: boolean }} o
 */
const voidHTML = ({ icon, title, text, actions = '', compact = false }) => '<section class="st-void st-pad' + (compact ? ' is-compact' : '') + '" aria-labelledby="st-void-h">' +
  '<div class="st-void-art" aria-hidden="true"><span class="st-void-card"></span><span class="st-void-card"></span>' +
  '<span class="st-void-card"><i></i><i></i></span><span class="st-void-pin">' + icon + '</span></div>' +
  '<h2 id="st-void-h">' + esc(title) + '</h2><p>' + esc(text) + '</p>' +
  (actions ? '<div class="st-actions" data-nav>' + actions + '</div>' : '') + '</section>';

/**
 * @param {string} href
 * @param {string} label
 * @param {boolean} [primary]
 */
const voidBtn = (href, label, primary = false) => '<a class="btn ' + (primary ? 'btn-primary' : 'btn-ghost') + '" href="' + href + '" data-hubtab>' + esc(label) + '</a>';

function laterEmptyHTML() {
  return getChannels().length
    ? voidHTML({ icon: ICON.clock, title: tr('Rien de côté pour l’instant'), text: tr('Touche l’horloge d’une vidéo YouTube : elle se range ici, et dans Ma liste, pour la regarder quand tu as le temps.'), actions: voidBtn('#/streaming/videos', tr('Voir les nouvelles vidéos'), true) + voidBtn('#/chaines', tr('Mes chaînes')) })
    : voidHTML({ icon: ICON.clock, title: tr('Rien de côté pour l’instant'), text: tr('Suis des chaînes YouTube, puis touche l’horloge d’une vidéo : elle se range ici pour la regarder quand tu as le temps.'), actions: voidBtn('#/chaines', tr('Ajouter des chaînes'), true) });
}

/**
 * Lives Twitch en français du moment (lt/channels/browse) : regarder d'un clic, suivre d'un autre.
 * @param {import('../../data/channels').ChannelHit[] | null | false} list null : chargement ; false : indisponible
 */
function popularHTML(list) {
  if (list === false || (Array.isArray(list) && !list.length)) return '';
  const followed = new Set(getChannels().filter((c) => c.p === 'tw').map((c) => c.id));
  const body = list === null
    ? '<div class="ch-hits" aria-busy="true">' + '<span class="ch-hit sk"></span>'.repeat(6) + '</div>'
    : '<div class="ch-hits" data-nav>' + list.slice(0, 12).map((h) => {
      const on = followed.has(h.id);
      return '<div class="ch-hit st-pop"><a class="st-pop-go" href="#/live/tw/' + esc(h.id) + '" data-go aria-label="' + esc(tr('{name} est en direct', { name: h.name })) + '">' +
        '<span class="ch-hit-ava is-live">' + avatarHTML(h.id, h.name, 'ch-ava ch-ava-xl') + '</span><span class="ch-hit-live">' + tr('EN DIRECT') + '</span>' +
        '<strong class="ch-hit-n">' + esc(h.name) + '</strong><span class="ch-hint ch-hit-m">' + esc(h.meta || 'Twitch') + '</span></a>' +
        (on ? '<span class="btn btn-sm btn-ghost is-on">✓ ' + tr('Suivie') + '</span>'
          : '<button type="button" class="btn btn-sm btn-primary" data-st-follow="' + esc(h.id) + '" data-st-n="' + esc(h.name) + '" aria-label="' + esc(tr('Suivre {name}', { name: h.name })) + '">' + tr('Suivre') + '</button>') + '</div>';
    }).join('') + '</div>';
  return '<section class="st-sec" aria-labelledby="st-pop-h"><h2 class="row-title" id="st-pop-h"><span class="ch-dot" aria-hidden="true"></span> ' + tr('En direct en français') + '</h2>' + body + '</section>';
}

const noTwitchFollowedHTML = () => voidHTML({ icon: ICON.tv, title: tr('Suis tes streamers préférés'), text: tr('Tu ne suis encore aucune chaîne Twitch. Choisis-en parmi celles en direct en ce moment, ou cherche un streamer par son nom.'), actions: voidBtn('#/chaines', tr('Chercher un streamer'), true), compact: true });

/**
 * Onglet En direct : les lives de tes chaînes, sinon un mot et les lives populaires à suivre.
 * @param {import('../../data/channels').Feed} feed
 * @param {import('../../data/channels').ChannelHit[] | null | false} popular
 */
function liveBodyHTML(feed, popular) {
  if (!feed.twitch) {
    return headHTML(TITLES.live()) + voidHTML({ icon: ICON.tv, title: tr('Les lives arrivent bientôt'), text: tr('Les lives Twitch ne sont pas encore ouverts sur ce serveur. En attendant, les vidéos de tes chaînes t’attendent.'), actions: voidBtn('#/streaming/videos', tr('Voir les nouvelles vidéos'), true) });
  }
  if (feed.lives.length) return headHTML(TITLES.live()) + '<div class="st-grid st-pad st-grid-live" data-nav>' + feed.lives.map(liveCardHTML).join('') + '</div>';
  const hasTw = getChannels().some((c) => c.p === 'tw');
  return headHTML(TITLES.live()) +
    (hasTw
      ? voidHTML({ icon: ICON.tv, title: tr('Aucune de tes chaînes n’est en direct pour le moment.'), text: tr('Dès qu’un de tes streamers lance un live, il apparaît ici. En attendant, jette un œil à ceux qui sont en direct.'), compact: true })
      : noTwitchFollowedHTML()) +
    popularHTML(popular);
}

/**
 * Onglet Vidéos : la grille, puis la ligne du bas où arrivent les vidéos plus anciennes (moreVideos.ts).
 * @param {import('../../data/channels').FeedVideo[]} list
 */
const videosHTML = (list) => headHTML(TITLES.videos()) +
  (list.length ? '<div class="st-grid st-pad st-grid-videos" data-nav>' + list.map((v) => videoCardHTML(v)).join('') + '</div>'
    : voidHTML({ icon: ICON.play, title: tr('Pas de nouvelle vidéo pour le moment.'), text: tr('Les prochaines vidéos de tes chaînes arriveront ici.'), actions: voidBtn('#/chaines', tr('Ajouter des chaînes'), true) })) +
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
    (!lives.length && !fresh.length && !up?.length ? voidHTML({ icon: ICON.play, title: tr('Rien de neuf pour le moment'), text: tr('Les nouvelles vidéos et les lives de tes chaînes apparaîtront ici. Suis-en d’autres pour avoir plus à regarder.'), actions: voidBtn('#/chaines', tr('Ajouter des chaînes'), true), compact: true }) : '') +
    (lives.length > 1 ? rowHTML('st-live-h', '<span class="ch-dot" aria-hidden="true"></span> ' + tr('En direct maintenant'), lives.slice(1).map(liveCardHTML).join('')) : '') +
    upcomingRowHTML(up) +
    (fresh.length ? gridHTML('st-new-h', tr('Nouvelles vidéos de tes chaînes'), fresh.slice(0, 12).map((v) => videoCardHTML(v)).join('')) : '') +
    tvBlockHTML(themes) +
    (later.length ? rowHTML('st-later-h', tr('À regarder plus tard'), later.map(laterCardHTML).join(''), '<a class="row-link" href="#/streaming/plus-tard" data-hubtab>' + tr('Tout voir') + '</a>') : '');
}

/**
 * @param {string} tab
 * @param {import('../../data/channels').Feed | null} feed
 * @param {{ name: string, items: unknown[] }[]} themes
 * @param {{ popular: import('../../data/channels').ChannelHit[] | null | false, videos: import('../../data/channels').FeedVideo[] | null, up: import('../../data/channels').UpcomingItem[] | null }} extra
 *   lives populaires (En direct) ; vidéos de l'onglet Vidéos (défilement infini) ; prochaines diffusions (Pour toi, En direct)
 */
function bodyHTML(tab, feed, themes, { popular, videos, up }) {
  const later = getLaterVideos();
  if (tab === 'plus-tard') {
    return headHTML(TITLES[tab](), tr('Les vidéos mises de côté, aussi dans Ma liste.')) +
      (later.length ? '<div class="st-grid st-pad" data-nav>' + later.map(laterCardHTML).join('') + '</div>' : laterEmptyHTML());
  }
  if (!getChannels().length) {
    if (tab === 'live') return headHTML(TITLES[tab]()) + noTwitchFollowedHTML() + popularHTML(popular);
    return headHTML(TITLES[tab]()) + voidHTML({ icon: ICON.play, title: tr('Suis tes créateurs préférés'), text: tr('Ajoute des chaînes YouTube ou des streamers Twitch : leurs nouvelles vidéos et leurs lives arrivent ici, lus dans les lecteurs officiels.'), actions: voidBtn('#/chaines', tr('Ajouter des chaînes'), true) });
  }
  if (!feed) return headHTML(TITLES[tab]()) + '<p class="st-wait st-pad" role="status">' + tr('Chargement de tes chaînes…') + '</p>';
  if (tab === 'live') return liveBodyHTML(feed, popular) + (feed.twitch ? upcomingGridHTML(up) : '');
  if (tab === 'videos') return videosHTML(videos ?? feed.videos);
  return pourToiHTML(feed, themes, up);
}

/**
 * Affiche un onglet de l'espace Streaming. `tvChannels` vient de page.js (chaînes du mode TV) ; renvoie la fonction de nettoyage.
 */
/**
 * Bouton Suivre des lives populaires : suit la chaîne (la page se repeint via onChannelsChange).
 * @param {() => import('../../data/channels').ChannelHit[] | null | false} list
 * @returns {(e: MouseEvent) => void}
 */
function followClick(list) {
  return (e) => {
    const b = e.target instanceof Element ? e.target.closest('[data-st-follow]') : null;
    if (!(b instanceof HTMLButtonElement)) return;
    const login = b.getAttribute('data-st-follow') || '';
    const hits = list();
    const hit = Array.isArray(hits) ? hits.find((h) => h.id === login) : undefined;
    if (!hit) return;
    b.disabled = true;
    followChannel({ p: 'tw', id: hit.id, n: hit.name }).then((ok) => {
      if (!ok) { b.disabled = false; b.textContent = tr('Tu suis déjà {n} chaînes, le maximum.', { n: MAX_CHANNELS }); }
    }, () => { b.disabled = false; });
  };
}

/**
 * @param {string} tab
 * @param {(feed: import('../../data/channels').Feed) => { name: string, items: unknown[] }[]} tvChannels
 */
export function showStreaming(tab, tvChannels) {
  const id = TITLES[tab] ? tab : 'pour-toi';
  state.kind = 'streaming';
  document.title = TITLES[id]() + ' · Laststream';
  /** @type {import('../../data/channels').Feed | null} */
  let feed = null;
  /** @type {import('../../data/channels').ChannelHit[] | null | false} */
  let popular = null;
  let popAsked = false;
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
  /** Onglet En direct sans live : les lives populaires, demandés une fois. */
  const askPopular = () => {
    const none = !getChannels().length;
    if (popAsked || id !== 'live' || (!none && (!feed || !feed.twitch || feed.lives.length))) return;
    popAsked = true;
    browseChannels('tw').then((r) => { popular = r.twitch ? r.hits : false; if (!r.twitch) twitchOff = true; }, () => { popular = false; })
      .then(() => { if (detailEl.querySelector('.st-page')) paint(false); });
  };
  /** @param {boolean} focus */
  const paint = (focus) => {
    // eslint-disable-next-line laststream/no-html-sink -- contenu échappé par esc() (cards.js, ce fichier)
    detailEl.innerHTML = topBar(false, streamingTabsHTML(id, twitchOff ? ['live'] : [])) + '<article class="st-page" aria-labelledby="st-h1">' + bodyHTML(id, feed, feed ? tvChannels(feed) : [], { popular, videos: more ? more.videos : null, up }) + '</article>';
    if (focus) detailEl.querySelector('#st-h1')?.focus({ preventScroll: true });
    more?.attach();
  };
  /** @param {boolean} force */
  const refresh = (force) => {
    const mine = ++token;
    if (!getChannels().length) { feed = null; up = null; more?.stop(); more = null; paint(false); askPopular(); return; }
    // Prochaines diffusions : à part, pour ne pas retarder les vidéos et les lives (pages vidéo et plannings plus lents).
    if (id === 'pour-toi' || id === 'live') {
      loadUpcoming().then((items) => { if (mine === token && detailEl.querySelector('.st-page')) { up = items; if (feed) paint(false); } }, () => undefined);
    }
    loadFeed(force).then((f) => { if (mine === token && detailEl.querySelector('.st-page')) { feed = f; twitchOff = !f.twitch; setMore(f); paint(false); askPopular(); } }, () => {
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
  const onClick = followClick(() => popular);
  detailEl.addEventListener('click', onClick);
  return () => { token++; unsub(); more?.stop(); detailEl.removeEventListener('click', onClick); };
}
