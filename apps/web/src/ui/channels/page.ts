/* Chaînes YouTube et Twitch (LAST-1738, flag « youtube-twitch ») : pages chargées à la demande.
 *  - #/chaines[/yt|/tw] : suivre des chaînes (adresse, @pseudo, login Twitch, import des abonnements Google Takeout) ;
 *  - #/video/yt/<id>    : une vidéo dans le lecteur officiel YouTube (youtube-nocookie), publicités comprises ;
 *  - #/live/tw/<login>  : un live dans le lecteur officiel Twitch, avec le chat officiel en panneau masquable (touche C) ;
 *  - #/chaines/tv       : mode TV, les vidéos s'enchaînent comme une chaîne ; ▲▼ change de chaîne, ◀▶ de vidéo.
 * Le serveur ne relaie aucune vidéo : tout passe par les lecteurs intégrés des plateformes et leurs règles. */
import { avatarHTML, laterCardHTML, paintAvatars, videoCardHTML } from './cards';
import { showStreaming } from './streaming';
import {
  followChannel, followMany, getChannels, getLaterVideos, isTwitchLogin, isYoutubeVideoId, loadAvatars, loadChannels, loadFeed, MAX_CHANNELS,
  onChannelsChange, parseTakeoutCsv, rememberAvatars, resolveChannel, unfollowChannel,
} from '../../data/channels';
import { channelsOn } from '../../data/flags';
import { t as tr } from '../../i18n';
import { LI } from '../../player/icons';
import { idleBars, lpBtn } from './watchChrome';
import { mountYoutubeWatch } from './ytWatch';
import { importWatchHistory } from './seenMarks';
import { Discover } from './discover';
import { detailEl, toastError } from '../dom';
import { teardownFiche } from '../fiche';
import { topBar } from '../fragments';
import { streamingTabsHTML } from '../hubTabs';
import { ICON } from '../icons';
import { goBack } from '../router';
import { state } from '../state.js';
import { esc } from '../util';
import type { Json } from '../../data/lt';
import type { Feed } from '../../data/channels';
import type { PlayerOpts, YtPlayer } from './ytWatch';

/** Vidéo ou live d'une chaîne du mode TV (kind « yt » ou « tw »). */
type TvItem = Json;
type TvChan = { name: string; items: TvItem[] };
/** API IFrame de YouTube posée par son script sur window. */
type YtWindow = Window & { YT?: Json; onYouTubeIframeAPIReady?: () => void };
const ytWin = window as YtWindow;

/** Nettoyage de la page affichée (lecteurs, écouteurs) : appelé en la quittant. */
let cleanup: (() => void) | null = null;
const view = { tab: 'yt', msg: '', err: false, busy: false };
/** Recherche et découverte de chaînes (discover.ts). */
const discover = new Discover({
  root: () => detailEl,
  tab: () => (view.tab === 'tw' ? 'tw' : 'yt'),
  followed: (msg, err, focusSel) => { view.msg = msg; view.err = err; paintManage(focusSel); },
  failed: (err) => toastError(tr('Impossible de modifier tes chaînes.'), err, 'chaines'),
});

export function teardownChannels() {
  if (cleanup) { const f = cleanup; cleanup = null; f(); }
}

function off() {
  // eslint-disable-next-line laststream/no-html-sink -- contenu échappé par esc() (cards.js, page.js)
  detailEl.innerHTML = topBar(false) + '<div class="ch-page"><p class="row-msg">' + tr('Les chaînes YouTube et Twitch ne sont pas disponibles pour le moment.') + '</p></div>';
}

// ---------- Mes chaînes ----------

function manageHTML() {
  const list = getChannels();
  const yt = view.tab === 'yt';
  const tab = (id: string, label: string) => '<button type="button" class="ch-tab" role="tab" data-ch-tab="' + id + '" aria-selected="' + (view.tab === id) + '">' + label + '</button>';
  const rows = list.length
    ? list.map((c) => '<div class="ch-item">' + avatarHTML(c.id, c.n) + '<div class="ch-item-t"><strong>' + esc(c.n) + '</strong><span class="ch-hint">' + (c.p === 'yt' ? 'YouTube' : 'Twitch') + '</span></div>' +
      '<button type="button" class="btn btn-ghost btn-sm" data-ch-unfollow="' + c.p + ':' + esc(c.id) + '" aria-label="' + esc(tr('Ne plus suivre {name}', { name: c.n })) + '">' + tr('Ne plus suivre') + '</button></div>').join('')
    : '<p class="ch-msg">' + tr('Aucune chaîne pour l’instant.') + '</p>';
  return topBar(false, streamingTabsHTML('chaines')) + '<article class="ch-page" aria-labelledby="ch-h1"><header><h1 id="ch-h1" tabindex="-1">' + tr('Mes chaînes') + '</h1>' +
    '<p class="ch-lead">' + tr('Les nouvelles vidéos et les lives de tes chaînes arrivent sur l’accueil. Tout se lit dans les lecteurs officiels de YouTube et de Twitch : les publicités et les règles des créateurs restent les leurs.') + '</p></header>' +
    '<section class="ch-box" aria-labelledby="ch-add-h"><h2 id="ch-add-h">' + tr('Ajouter une chaîne') + '</h2>' +
    '<div class="ch-tabs" role="tablist">' + tab('yt', 'YouTube') + tab('tw', 'Twitch') + '</div>' +
    '<form class="ch-add ch-search" data-ch-form role="search"><label class="sr-only" for="ch-q">' + (yt ? tr('Cherche une chaîne YouTube, ou colle son lien') : tr('Cherche un streamer Twitch, ou colle son lien')) + '</label>' +
    '<span class="ch-search-f"><span class="ch-search-i" aria-hidden="true">' + ICON.search + '</span>' +
    '<input id="ch-q" class="set-input" name="q" type="search" autocomplete="off" spellcheck="false" placeholder="' + esc(yt ? tr('Cherche une chaîne YouTube, ou colle son lien') : tr('Cherche un streamer Twitch, ou colle son lien')) + '"></span>' +
    '<button type="submit" class="btn btn-primary"' + (view.busy ? ' disabled' : '') + '>' + (view.busy ? tr('Recherche…') : tr('Chercher')) + '</button></form>' +
    '<p class="ch-msg' + (view.err ? ' is-err' : '') + '" role="status">' + esc(view.msg) + '</p>' +
    '<div id="ch-results" class="ch-disc">' + discover.html() + '</div>' +
    (yt
      ? '<div class="ch-add"><span class="btn btn-ghost ch-file">' + tr('Importer mes abonnements YouTube') + '<input type="file" accept=".csv,text/csv" data-ch-import aria-label="' + esc(tr('Importer mes abonnements YouTube')) + '"></span></div>' +
        '<p class="ch-hint">' + tr('Dans Google Takeout, exporte « YouTube et YouTube Music », puis choisis le fichier subscriptions.csv. Il reste sur cet appareil : rien n’est lu sur ton compte Google.') + '</p>' +
        '<div class="ch-add"><span class="btn btn-ghost ch-file">' + tr('Importer mon historique YouTube') + '<input type="file" accept=".json,.html,application/json,text/html" data-ch-history aria-label="' + esc(tr('Importer mon historique YouTube')) + '"></span></div>' +
        '<p class="ch-hint">' + tr('Dans le même export, choisis historique/watch-history (JSON ou HTML) : les vidéos que tu as vues sur YouTube sont cochées « Vu », sur tous tes appareils.') + '</p>'
      : '<p class="ch-hint">' + tr('Les lives de tes streamers apparaissent dans « En direct maintenant » dès qu’ils démarrent.') + '</p>') +
    '</section>' +
    '<section class="ch-box" aria-labelledby="ch-list-h"><h2 id="ch-list-h">' + tr('Chaînes suivies') + ' <span class="ch-hint">' + list.length + ' / ' + MAX_CHANNELS + '</span></h2>' +
    '<div class="ch-list">' + rows + '</div>' +
    (list.length ? '<a class="btn btn-primary" style="align-self:flex-start" href="#/chaines/tv" data-go>' + tr('Lancer le mode TV') + '</a>' : '') +
    '</section>' + laterSectionHTML() + '</article>';
}

function laterSectionHTML() {
  const list = getLaterVideos();
  if (!list.length) return '';
  return '<section class="ch-box" aria-labelledby="ch-later-h"><h2 id="ch-later-h">' + tr('Vidéos à regarder plus tard') + '</h2><div class="ch-row" data-nav>' + list.map(laterCardHTML).join('') + '</div></section>';
}

function paintManage(focusSel?: string) {
  if (state.kind !== 'channels') return;
  const keep = detailEl.querySelector('#ch-q');
  const value = keep instanceof HTMLInputElement ? keep.value : '';
  if (!focusSel && keep && document.activeElement === keep) focusSel = '#ch-q';
  // eslint-disable-next-line laststream/no-html-sink -- contenu échappé par esc()
  detailEl.innerHTML = manageHTML();
  const q = detailEl.querySelector('#ch-q');
  if (q instanceof HTMLInputElement) q.value = value;
  if (focusSel) detailEl.querySelector<HTMLElement>(focusSel)?.focus({ preventScroll: true });
  void loadAvatars().then((got) => { if (got && state.kind === 'channels') paintAvatars(detailEl); });
}

async function submitFollow(raw: string) {
  const q = raw.trim();
  if (!q) return;
  view.busy = true; view.msg = ''; view.err = false;
  paintManage('#ch-q');
  try {
    const ch = await resolveChannel(q, view.tab === 'tw' ? 'tw' : 'yt');
    rememberAvatars([ch]);
    const ok = await followChannel({ p: ch.platform, id: ch.id, n: ch.name });
    view.msg = ok ? tr('{name} est suivie.', { name: ch.name }) : tr('Tu suis déjà {n} chaînes, le maximum.', { n: MAX_CHANNELS });
    view.err = !ok;
    const input = detailEl.querySelector('#ch-q');
    if (ok && input instanceof HTMLInputElement) input.value = '';
  } catch (err) {
    const code = err && typeof err === 'object' && 'code' in err ? String(err.code) : '';
    view.msg = code === 'invalid_channel' ? tr('Ce lien n’est pas celui d’une chaîne YouTube ou Twitch.') : code === 'channel_not_found' ? tr('Chaîne introuvable. Vérifie le lien ou le pseudo.') : tr('Impossible de trouver cette chaîne pour le moment. Réessaie dans un instant.');
    view.err = true;
  } finally {
    view.busy = false;
    paintManage('#ch-q');
  }
}

async function importCsv(file: File) {
  try {
    const list = parseTakeoutCsv(await file.text());
    if (!list.length) { view.msg = tr('Aucun abonnement trouvé dans ce fichier.'); view.err = true; paintManage(); return; }
    const added = await followMany(list);
    view.msg = tr('{n} chaînes ajoutées.', { n: added }); view.err = false;
  } catch (err) {
    view.msg = tr('Impossible de lire ce fichier.'); view.err = true;
    toastError(view.msg, err, 'chaines');
  }
  paintManage();
}

function showChannels(tab: string) {
  teardownChannels();
  teardownFiche();
  state.kind = 'channels';
  document.title = tr('Mes chaînes · Laststream');
  if (!channelsOn()) { off(); return; }
  if (tab === 'yt' || tab === 'tw') view.tab = tab;
  view.msg = '';
  discover.q = '';
  paintManage('#ch-h1');
  void discover.load();
  void loadChannels().then(() => paintManage());
  const unsub = onChannelsChange(() => paintManage());
  const onClick = (e: Event) => {
    const t = e.target instanceof Element ? e.target : null;
    if (!t || !t.closest('.ch-page')) return;
    const tabB = t.closest('[data-ch-tab]');
    if (tabB) {
      view.tab = tabB.getAttribute('data-ch-tab') === 'tw' ? 'tw' : 'yt'; view.msg = ''; discover.q = '';
      paintManage('[data-ch-tab][aria-selected="true"]');
      discover.reset();
      return;
    }
    if (discover.click(t)) return;
    const un = t.closest('[data-ch-unfollow]');
    if (un) {
      const [p, id] = (un.getAttribute('data-ch-unfollow') || '').split(':');
      void unfollowChannel(p === 'tw' ? 'tw' : 'yt', id || '').catch((err) => toastError(tr('Impossible de modifier tes chaînes.'), err, 'chaines'));
    }
  };
  const onSubmit = (e: Event) => {
    const form = e.target instanceof Element ? e.target.closest('[data-ch-form]') : null;
    if (!form) return;
    e.preventDefault();
    const q = form.querySelector('#ch-q');
    if (!(q instanceof HTMLInputElement) || view.busy) return;
    if (!discover.submit(q.value)) void submitFollow(q.value);
  };
  const onInput = (e: Event) => {
    if (e.target instanceof HTMLInputElement && e.target.id === 'ch-q') discover.type(e.target.value);
  };
  const onChange = (e: Event) => {
    const input = e.target instanceof HTMLInputElement && e.target.matches('[data-ch-import]') ? e.target : null;
    const file = input?.files?.[0];
    if (file) void importCsv(file);
    const hist = e.target instanceof HTMLInputElement && e.target.matches('[data-ch-history]') ? e.target.files?.[0] : null;
    if (hist) void importWatchHistory(hist).then((r) => { view.msg = r.msg; view.err = r.err; paintManage(); });
  };
  detailEl.addEventListener('click', onClick);
  detailEl.addEventListener('submit', onSubmit);
  detailEl.addEventListener('change', onChange);
  detailEl.addEventListener('input', onInput);
  cleanup = () => {
    unsub();
    discover.stop();
    detailEl.removeEventListener('input', onInput);
    detailEl.removeEventListener('click', onClick);
    detailEl.removeEventListener('submit', onSubmit);
    detailEl.removeEventListener('change', onChange);
  };
}

// ---------- Lecteurs officiels ----------

let ytApi: Promise<Json> | null = null;
/** API IFrame officielle de YouTube, chargée une fois à la première vidéo. */
function loadYoutubeApi() {
  if (ytWin.YT && ytWin.YT.Player) return Promise.resolve(ytWin.YT);
  ytApi ??= new Promise((resolve, reject) => {
    const prev = ytWin.onYouTubeIframeAPIReady;
    ytWin.onYouTubeIframeAPIReady = () => { if (typeof prev === 'function') prev(); resolve(ytWin.YT); };
    const s = document.createElement('script');
    s.src = 'https://www.youtube.com/iframe_api';
    s.async = true;
    s.onerror = () => { ytApi = null; reject(new Error('youtube_api')); };
    document.head.appendChild(s);
  });
  return ytApi;
}

/** Lecteur YouTube dans `host` ; `onEnd` à la fin de la vidéo. Renvoie le lecteur (ou null si l'API n'a pas pu charger). */
async function youtubePlayer(host: HTMLElement, id: string, { onEnd, onReady, onState, vars }: Partial<PlayerOpts> = {}): Promise<YtPlayer | null> {
  try {
    const YT = await loadYoutubeApi();
    if (!host.isConnected) return null;
    const div = document.createElement('div');
    host.replaceChildren(div);
    return new YT.Player(div, {
      videoId: id,
      host: 'https://www.youtube-nocookie.com',
      playerVars: { autoplay: 1, rel: 0, playsinline: 1, origin: location.origin, ...vars },
      events: {
        onReady: (e: { target: YtPlayer }) => onReady?.(e.target),
        onStateChange: (e: { data: number }) => { onState?.(e.data); if (e.data === 0) onEnd?.(); },
      },
    });
  } catch {
    // API bloquée (bloqueur, réseau) : simple lecteur intégré, sans enchaînement automatique.
    // eslint-disable-next-line laststream/no-html-sink -- contenu échappé par esc() (cards.js, page.js)
    if (host.isConnected) host.innerHTML = '<iframe src="https://www.youtube-nocookie.com/embed/' + esc(id) + '?autoplay=1&rel=0&playsinline=1" allow="autoplay; encrypted-media; fullscreen; picture-in-picture" allowfullscreen title="YouTube"></iframe>';
    return null;
  }
}

/** Vidéo YouTube dans le lecteur officiel, habillée comme le lecteur des films (ytWatch.ts). */
function showVideo(id: string) {
  teardownChannels();
  teardownFiche();
  state.kind = 'channel-video';
  if (!channelsOn() || !isYoutubeVideoId(id)) { off(); return; }
  document.title = 'YouTube · Laststream';
  cleanup = mountYoutubeWatch(detailEl, id, { create: youtubePlayer, back: goBack });
}

const CHAT_KEY = 'laststream.ch.chat';
const chatShown = () => { try { return localStorage.getItem(CHAT_KEY) !== '0'; } catch { return true; } };

function twitchFrames(login: string) {
  const parent = encodeURIComponent(location.hostname || 'localhost');
  return {
    player: 'https://player.twitch.tv/?channel=' + encodeURIComponent(login) + '&parent=' + parent + '&autoplay=true',
    chat: 'https://www.twitch.tv/embed/' + encodeURIComponent(login) + '/chat?parent=' + parent + '&darkpopout',
  };
}

function showLive(login: string) {
  teardownChannels();
  teardownFiche();
  state.kind = 'channel-live';
  if (!channelsOn() || !isTwitchLogin(login)) { off(); return; }
  const name = getChannels().find((c) => c.p === 'tw' && c.id === login)?.n || login;
  document.title = name + ' · Twitch · Laststream';
  const urls = twitchFrames(login);
  const shown = chatShown();
  const chatLabel = (on: boolean) => (on ? tr('Masquer le chat (C)') : tr('Afficher le chat (C)'));
  // eslint-disable-next-line laststream/no-html-sink -- contenu échappé par esc() (cards.js, page.js)
  detailEl.innerHTML = '<div class="ch-watch ch-live" role="dialog" aria-modal="true" aria-label="Twitch"><div class="lp ch-lp ch-stage is-ui"><div class="ch-frame">' +
    '<iframe src="' + esc(urls.player) + '" allow="autoplay; fullscreen" allowfullscreen title="' + esc(tr('Live de {name}', { name })) + '"></iframe></div>' +
    // Zone du haut : réveille la barre au survol (l'iframe Twitch garde ses propres contrôles en bas).
    '<div class="ch-wake" aria-hidden="true"></div>' +
    '<div class="lp-top">' + lpBtn('back', LI.back, tr('Retour (Échap)'), { extra: ' data-ch-back', cls: 'lp-close' }) +
      '<div class="lp-heading"><p class="lp-title">' + esc(name) + '</p><p class="lp-sub"><span class="ch-live-dot" aria-hidden="true"></span>' + tr('En direct sur Twitch') + '</p></div>' +
      '<div class="lp-top-r">' + lpBtn('chat', LI.dialog, chatLabel(shown), { extra: ' data-ch-chat aria-pressed="' + shown + '"', cls: shown ? 'is-active' : '' }) + '</div></div></div>' +
    '<aside class="ch-chat" aria-label="' + esc(tr('Chat du live')) + '"' + (shown ? '' : ' hidden') + '><div class="ch-chat-h"><strong>' + tr('Chat') + '</strong><span>' + tr('Chat officiel Twitch') + '</span>' +
    '<button type="button" class="ch-round" data-ch-chat aria-label="' + esc(tr('Masquer le chat')) + '">' + ICON.close + '</button></div>' +
    (shown ? '<iframe src="' + esc(urls.chat) + '" title="' + esc(tr('Chat du live')) + '"></iframe>' : '') + '</aside></div>';
  const stage = detailEl.querySelector('.ch-lp') as HTMLElement;
  const bars = idleBars(stage, () => false);
  stage.querySelector('.ch-wake')?.addEventListener('pointerenter', bars.wake);
  const toggleChat = () => {
    const aside = detailEl.querySelector<HTMLElement>('.ch-chat');
    if (!aside) return;
    const on = aside.hidden === true;
    aside.hidden = !on;
    // eslint-disable-next-line laststream/no-html-sink -- contenu échappé par esc() (cards.js, page.js)
    if (on && !aside.querySelector('iframe')) aside.insertAdjacentHTML('beforeend', '<iframe src="' + esc(urls.chat) + '" title="' + esc(tr('Chat du live')) + '"></iframe>');
    try { localStorage.setItem(CHAT_KEY, on ? '1' : '0'); } catch { /* réglage gardé pour cette page */ }
    const b = detailEl.querySelector('.lp-top [data-ch-chat]');
    if (b) { b.setAttribute('aria-pressed', String(on)); b.classList.toggle('is-active', on); b.setAttribute('aria-label', chatLabel(on)); b.setAttribute('data-tip', chatLabel(on)); }
  };
  const onKey = (e: KeyboardEvent) => {
    const typing = e.target instanceof HTMLElement && (e.target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName));
    if (typing) return;
    if (e.key === 'Escape' || e.key === 'Backspace') { e.preventDefault(); goBack(); } else if (e.key === 'c' || e.key === 'C') { e.preventDefault(); toggleChat(); }
  };
  const onClick = (e: Event) => {
    const t = e.target instanceof Element ? e.target : null;
    if (!t) return;
    if (t.closest('[data-ch-back]')) goBack();
    else if (t.closest('[data-ch-chat]')) toggleChat();
  };
  document.addEventListener('keydown', onKey);
  detailEl.addEventListener('click', onClick);
  detailEl.querySelector<HTMLElement>('[data-ch-back]')?.focus({ preventScroll: true });
  cleanup = () => {
    bars.stop();
    document.removeEventListener('keydown', onKey);
    detailEl.removeEventListener('click', onClick);
  };
}

// ---------- Mode TV ----------

/** Chaînes du mode TV : « Mes abonnements » (tout, du plus récent), « En direct », puis une par chaîne YouTube suivie. */
export function tvChannels(feed: Feed): TvChan[] {
  const out: TvChan[] = [];
  if (feed.videos.length) out.push({ name: tr('Mes abonnements'), items: feed.videos.map((v) => ({ kind: 'yt', ...v })) });
  if (feed.lives.length) out.push({ name: tr('En direct'), items: feed.lives.map((l) => ({ kind: 'tw', ...l, id: l.login })) });
  const byChannel = new Map<string, TvChan>();
  for (const v of feed.videos) {
    if (!byChannel.has(v.channelId)) byChannel.set(v.channelId, { name: v.channel, items: [] });
    byChannel.get(v.channelId)!.items.push({ kind: 'yt', ...v });
  }
  for (const ch of byChannel.values()) if (ch.items.length > 1) out.push(ch);
  return out;
}

function showTv() {
  teardownChannels();
  teardownFiche();
  state.kind = 'channel-tv';
  if (!channelsOn()) { off(); return; }
  document.title = tr('Mode TV · Laststream');
  // eslint-disable-next-line laststream/no-html-sink -- contenu échappé par esc() (cards.js, page.js)
  detailEl.innerHTML = '<div class="ch-tv" role="dialog" aria-modal="true" aria-label="' + esc(tr('Mode TV')) + '"><div class="ch-frame" data-ch-frame></div>' +
    '<div class="ch-tv-ui" data-ch-ui></div></div>';
  const root = detailEl.querySelector('.ch-tv') as HTMLElement;
  const frame = detailEl.querySelector('[data-ch-frame]') as HTMLElement;
  const ui = detailEl.querySelector('[data-ch-ui]') as HTMLElement;
  const tv = { chans: [] as TvChan[], c: 0, i: 0, player: null as YtPlayer | null, idle: 0, alive: true };

  const current = () => tv.chans[tv.c]?.items[tv.i];
  const paintUi = () => {
    const ch = tv.chans[tv.c];
    const it = current();
    if (!ch || !it) {
      // eslint-disable-next-line laststream/no-html-sink -- texte fixe
      ui.innerHTML = '<div class="ch-tv-empty"><div><p>' + tr('Rien à enchaîner pour l’instant : suis des chaînes pour remplir le mode TV.') + '</p><p><a class="btn btn-primary" href="#/chaines" data-go>' + tr('Ajouter des chaînes') + '</a></p></div></div>' +
        '<button type="button" class="ch-round ch-tv-close" data-ch-back aria-label="' + esc(tr('Quitter le mode TV')) + '">' + ICON.close + '</button>';
      return;
    }
    const next = ch.items.slice(tv.i + 1, tv.i + 5);
    // eslint-disable-next-line laststream/no-html-sink -- contenu échappé par esc() et cards.js
    ui.innerHTML = '<nav class="ch-tv-nav" aria-label="' + esc(tr('Chaînes')) + '"><h2>' + tr('CHAÎNES') + '</h2>' +
      tv.chans.map((x, n: number) => '<button type="button" class="ch-tv-ch" data-ch-tv="' + n + '"' + (n === tv.c ? ' aria-current="true"' : '') + '><b>' + (n + 1) + '</b><span><strong>' + esc(x.name) + '</strong><small>' + esc(x.items[n === tv.c ? tv.i : 0]?.title || '') + '</small></span></button>').join('') +
      '</nav><button type="button" class="ch-round ch-tv-close" data-ch-back aria-label="' + esc(tr('Quitter le mode TV')) + '">' + ICON.close + '</button>' +
      '<div class="ch-tv-low"><div><p>' + esc((it.channel || '') + ' · ' + ch.name) + '</p><h1>' + esc(it.title || it.channel || '') + '</h1></div>' +
      '<div class="ch-tv-next">' + next.map((v: TvItem) => (v.kind === 'yt' ? videoCardHTML(v, { noLater: true, noNew: true }) : '')).join('') +
      '<div class="ch-tv-keys"><span><b>▲ ▼</b> ' + tr('changer de chaîne') + '</span><span><b>◀ ▶</b> ' + tr('vidéo précédente, suivante') + '</span><span><b>OK</b> ' + tr('pause') + ' · <b>Échap</b> ' + tr('quitter') + '</span></div></div></div>';
  };
  const wake = () => {
    root.classList.remove('is-idle');
    clearTimeout(tv.idle);
    tv.idle = window.setTimeout(() => root.classList.add('is-idle'), 5000);
  };
  const play = () => {
    try { tv.player?.destroy(); } catch { /* déjà parti */ }
    tv.player = null;
    const it = current();
    paintUi();
    wake();
    if (!it) { frame.replaceChildren(); return; }
    if (it.kind === 'tw') {
      const urls = twitchFrames(it.login);
      // eslint-disable-next-line laststream/no-html-sink -- contenu échappé par esc() (cards.js, page.js)
      frame.innerHTML = '<iframe src="' + esc(urls.player) + '" allow="autoplay; fullscreen" allowfullscreen title="Twitch"></iframe>';
      return;
    }
    void youtubePlayer(frame, it.id, { onEnd: () => step(1) }).then((p) => { if (tv.alive) tv.player = p; else try { p?.destroy(); } catch { /* */ } });
  };
  const step = (d: number) => {
    const ch = tv.chans[tv.c];
    if (!ch) return;
    tv.i = (tv.i + d + ch.items.length) % ch.items.length;
    play();
  };
  const zap = (d: number) => {
    if (!tv.chans.length) return;
    tv.c = (tv.c + d + tv.chans.length) % tv.chans.length;
    tv.i = 0;
    play();
  };
  const togglePause = () => {
    const p = tv.player;
    if (!p || typeof p.getPlayerState !== 'function') return;
    if (p.getPlayerState() === 1) p.pauseVideo(); else p.playVideo();
  };
  const onKey = (e: KeyboardEvent) => {
    wake();
    if (e.key === 'ArrowUp') { e.preventDefault(); zap(-1); } else if (e.key === 'ArrowDown') { e.preventDefault(); zap(1); } else if (e.key === 'ArrowLeft') { e.preventDefault(); step(-1); } else if (e.key === 'ArrowRight') { e.preventDefault(); step(1); } else if (e.key === 'Enter' || e.key === ' ') { if (!(e.target instanceof Element && e.target.closest('button,a'))) { e.preventDefault(); togglePause(); } } else if (e.key === 'Escape' || e.key === 'Backspace') { e.preventDefault(); goBack(); }
  };
  const onClick = (e: Event) => {
    const t = e.target instanceof Element ? e.target : null;
    if (!t) return;
    if (t.closest('[data-ch-back]')) { goBack(); return; }
    const ch = t.closest('[data-ch-tv]');
    if (ch) { tv.c = Number(ch.getAttribute('data-ch-tv')) || 0; tv.i = 0; play(); return; }
    const card = t.closest('.ch-tv-next [data-ch-video]');
    if (card) {
      e.preventDefault();
      e.stopPropagation();
      const idx = tv.chans[tv.c]?.items.findIndex((x: TvItem) => x.id === card.getAttribute('data-ch-video'));
      if (idx >= 0) { tv.i = idx; play(); }
    }
  };
  document.addEventListener('keydown', onKey);
  detailEl.addEventListener('click', onClick, true);
  root.addEventListener('pointermove', wake);
  cleanup = () => {
    tv.alive = false;
    clearTimeout(tv.idle);
    document.removeEventListener('keydown', onKey);
    detailEl.removeEventListener('click', onClick, true);
    try { tv.player?.destroy(); } catch { /* déjà parti */ }
  };
  ui.innerHTML = '<div class="ch-tv-empty"><p role="status">' + tr('Chargement de tes chaînes…') + '</p></div>';
  void loadChannels().then(() => loadFeed()).then((feed) => {
    if (!tv.alive) return;
    tv.chans = tvChannels(feed);
    play();
  }, (err) => {
    if (!tv.alive) return;
    toastError(tr('Impossible de charger tes chaînes.'), err, 'chaines');
    tv.chans = [];
    paintUi();
  });
}

/** Espace Streaming (#/streaming[/live|/videos|/plus-tard]). */
function openStreaming(tab: string) {
  teardownChannels();
  teardownFiche();
  if (!channelsOn()) { off(); return; }
  cleanup = showStreaming(tab || 'pour-toi', tvChannels);
}

/** Adresse du routeur (#/chaines(/yt|/tw|/tv), #/video/yt/<id>, #/live/tw/<login>) vers la vue qui lui correspond. */
export function showRoute(h: string) {
  const [, a, b, c] = h.split('/');
  if (a === 'streaming') openStreaming(b || '');
  else if (a === 'video') showVideo(c);
  else if (a === 'live') showLive(c);
  else if (b === 'tv') showTv();
  else showChannels(b || '');
}
