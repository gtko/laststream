/* Accueil : « En direct maintenant » et « Nouvelles vidéos de tes chaînes » (LAST-1738, flag « youtube-twitch »).
 * Chargé à la demande après le premier affichage de l'accueil, hors profil enfant. Les nouveautés sont relues toutes les
 * deux minutes tant que l'accueil est affiché ; un streamer suivi qui démarre fait apparaître un bandeau discret (jamais
 * pendant une lecture : l'accueil est alors masqué). */
import { avatarHTML, liveCardHTML, videoCardHTML } from './cards';
import { getChannels, loadChannels, loadFeed, onChannelsChange } from '../../data/channels';
import { channelsOn } from '../../data/flags';
import { t as tr } from '../../i18n';
import { settleBlock } from '../homeGhost';
import { esc } from '../util';
import type { Feed } from '../../data/channels';

const REFRESH_MS = 2 * 60e3;
const SEEN_KEY = 'laststream.ch.liveSeen';
let timer = 0;
let unsub: (() => void) | null = null;
let run = 0;

const tvIcon = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2" y="5" width="20" height="14" rx="2"/><path d="M10 9l5 3-5 3z"/></svg>';

function emptyHTML() {
  return '<section class="row-section" aria-labelledby="h-ch-empty"><div class="ch-head"><h2 class="row-title" id="h-ch-empty">' + tr('Tes chaînes YouTube et Twitch') + '</h2></div>' +
    '<div class="ch-box" style="flex-direction:row;align-items:center;flex-wrap:wrap"><p class="ch-msg" style="flex:1 1 320px">' +
    tr('Suis tes chaînes préférées : leurs nouvelles vidéos et leurs lives arrivent ici, lus dans les lecteurs officiels.') + '</p>' +
    '<a class="btn btn-primary" href="#/chaines" data-go>' + tr('Ajouter des chaînes') + '</a></div></section>';
}

function sectionsHTML(feed: Feed) {
  let html = '';
  if (feed.lives.length) {
    html += '<section class="row-section" aria-labelledby="h-ch-live"><div class="ch-head"><h2 class="row-title" id="h-ch-live"><span class="ch-dot" aria-hidden="true"></span> ' +
      tr('En direct maintenant') + '</h2></div><div class="ch-row" data-nav>' + feed.lives.map(liveCardHTML).join('') + '</div></section>';
  }
  if (feed.videos.length) {
    html += '<section class="row-section" aria-labelledby="h-ch-new"><div class="ch-head"><h2 class="row-title" id="h-ch-new">' + tr('Nouvelles vidéos de tes chaînes') + '</h2>' +
      '<a class="row-link" href="#/chaines" data-go>' + tr('Gérer') + '</a>' +
      '<a class="btn btn-primary btn-sm ch-tv-btn" href="#/chaines/tv" data-go>' + tvIcon + tr('Lancer le mode TV') + '</a></div>' +
      '<div class="ch-row" data-nav>' + feed.videos.slice(0, 20).map((v) => videoCardHTML(v)).join('') + '</div></section>';
  }
  return html;
}

/** Bandeau « X est en direct » pour un live qui n'avait pas encore été vu sur cet appareil. */
function announceLives(lives: Feed['lives']) {
  let seen: unknown = [];
  try { seen = JSON.parse(sessionStorage.getItem(SEEN_KEY) || '[]'); } catch { seen = []; }
  const first = !Array.isArray(seen) || sessionStorage.getItem(SEEN_KEY) === null;
  const now = lives.map((l) => l.login + '@' + l.startedAt);
  try { sessionStorage.setItem(SEEN_KEY, JSON.stringify(now)); } catch { /* stockage indisponible */ }
  if (first) return; // première lecture de la session : les rangées suffisent
  const fresh = lives.find((l) => !(seen as string[]).includes(l.login + '@' + l.startedAt));
  if (!fresh || document.querySelector('.ch-toast')) return;
  const el = document.createElement('div');
  el.className = 'ch-toast';
  el.setAttribute('role', 'status');
  // eslint-disable-next-line laststream/no-html-sink -- contenu échappé par esc() (cards.js, page.js)
  el.innerHTML = (fresh.thumb ? '<img src="' + esc(fresh.thumb) + '" alt="">' : avatarHTML(fresh.login, fresh.channel)) +
    '<div class="ch-toast-t"><strong>' + esc(tr('{name} est en direct', { name: fresh.channel })) + '</strong><span>' + esc(fresh.title) + '</span>' +
    '<div class="ch-toast-a"><a class="btn btn-primary btn-sm" href="#/live/tw/' + esc(fresh.login) + '" data-go>' + tr('Regarder') + '</a>' +
    '<button type="button" class="btn btn-ghost btn-sm" data-ch-toast-close>' + tr('Ignorer') + '</button></div></div>';
  const close = () => el.remove();
  el.addEventListener('click', (e) => { if (e.target instanceof Element && (e.target.closest('[data-ch-toast-close]') || e.target.closest('a'))) close(); });
  setTimeout(close, 15_000);
  document.body.appendChild(el);
}

async function paint(slot: HTMLElement, force: boolean) {
  const token = ++run;
  // eslint-disable-next-line laststream/no-html-sink -- contenu échappé par esc() (cards.js, page.js)
  if (!getChannels().length) { slot.innerHTML = emptyHTML(); return; }
  try {
    const feed = await loadFeed(force);
    if (token !== run || !slot.isConnected) return;
    // eslint-disable-next-line laststream/no-html-sink -- contenu échappé dans cards.js
    slot.innerHTML = sectionsHTML(feed);
    announceLives(feed.lives);
  } catch {
    if (token === run && slot.isConnected && !slot.innerHTML) slot.innerHTML = '';
  }
}

/** Pose les rangées dans l'emplacement de l'accueil (#chan-slot) et les tient à jour tant qu'il est affiché. */
export function mountChannelRows() {
  const slot = document.getElementById('chan-slot');
  if (!slot || !channelsOn()) return;
  void paint(slot, false);
  void loadChannels().then(() => (slot.isConnected ? paint(slot, false) : undefined)).catch(() => undefined).finally(() => settleBlock('chan'));
  unsub?.();
  unsub = onChannelsChange(() => { const s = document.getElementById('chan-slot'); if (s) void paint(s, true); });
  clearInterval(timer);
  timer = window.setInterval(() => {
    const s = document.getElementById('chan-slot');
    if (!s) { clearInterval(timer); unsub?.(); unsub = null; return; }
    if (document.visibilityState === 'visible' && !s.closest('[hidden]')) void paint(s, true);
  }, REFRESH_MS);
}

