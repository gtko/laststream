import { auth, isKidProfile, isServerMode, onAuthChange } from '../data/auth';
import type { Json } from '../data/lt';
import { onPartyInvite, subscribe as socialSubscribe } from '../data/socialStore';
import { UserApiError } from '../data/userApi';
import { userStore } from '../data/userStore';
import { partyBridge } from '../party/bridge';
import { endReasonText, joinLinkOf } from '../party/join';
import {
  buildSourceRows, CONTROL_OPTIONS, countdownLeft, eventText, hostSourceLine, launchText, neighborKey, noSourceInRoomLanguage, REACTION_OPTIONS, readySummary, readyText,
  matchesSourceFilter, recentBubbles, settingsSummary, sourceFilters, sourceLanguageWarning, sourceSearchText, startWithoutText, WAIT_LATE_OPTIONS, type SourceRow,
} from '../party/lobbyModel';
import { bestSource, chooseSource, roomLangOf, sourceLabel } from '../party/sourceChoice';
import { badSources, sourceKey as badSourceKey } from '../player/memory';
import { sourceKeyOf } from '../sources/info';
import { webCompatContext } from '../sources/load';
import { webCompatOf } from '../sources/webCompat';
import { COUNTDOWN_DEFAULT_SEC, partyErrorText } from '../party/protocol';
import { loadSources, pollSources, type SourceRequest } from '../sources/load';
import { openPartyCreate } from './partyCreate';
import { friendsListHTML, invitedPids, inviteInto } from './partyfriends';
import { handlePartyCreateError } from './partyerrors';
import { cssUrl, safeTmdbImage } from './safeImg';
import { toast } from './dom';
import { shareBase } from './invites';
import { registerSocialHook } from './socialHooks';
import { togglePartyPanel } from './partypanel';
import { pushLayer } from './backStack';
import { qrSvg } from './qrcode';
import { groupArrow, isTv } from './partyLobbyKeys';
import { isAndroidApp } from '../data/config';
import {
  actBtn, chatItem, ICON, inviteCardHTML, leavePaneHTML, linkBoxHTML, paneHead, participantCard, seg, shareUrl, shellHTML, sourceFiltersHTML, sourceListHTML, voteHTML,
} from './partyLobbyView';
import { closePicker, openVotePicker, pickerOpen } from './partyLobbyPicker';
import { copyToClipboard, esc } from './util';
import { t as tr } from '../i18n';

const MAX_PARTICIPANTS_FALLBACK = 20;
const SEARCH_POLL_MAX = 8;
const SEARCH_POLL_MS = 2000;
const COUNTDOWN_TOLERANCE_MS = 1000;
const DECLARE_DELAY_MS = 300;


let root: HTMLElement | null = null;
let client: Json = null;
let offs: (() => void)[] = [];
let tab = 'chat';
let linkCopied = false;
let copiedTimer = 0;
let linkBusy = false;
let renderQueued = false;
let countTimer = 0;
let launched = false;
let countdownDue: number | null = null;
let countdownSeen = false;
let declareTimer = 0;
let myVote = '';
let lastVoteOptions: Json[] = [];
let feed: Json[] = [];
let prep = { phase: 'idle', quality: '' };
let prepRun = 0;
const freshSources = (): Json => ({ views: [], loaded: null, searching: false, explicit: '', selected: null, declared: '', order: [] });
let src = freshSources();
let socialOff: (() => void) | null = null;
let opener: Json = null;
let sheet = '';
let srcFilter = '';
let releaseSheet: (() => void) | null = null;
let unread = 0;
let bubbleTimer = 0;
let qrLink = '';
let qrTried = false;
let releaseBack: (() => void) | null = null;
let openSeq = 0;
let manualLink = '';

const isHost = () => !!(client && client.isHost);
const myName = () => (client && client.you ? client.you.username : '');
const sNow = () => (client ? client.serverNow() : Date.now());

function actionsHTML(sum: Json) {
  const left = countdownLeft(client.countdownAt, sNow());
  const counting = left !== null;
  const chat = actBtn('data-pl-open="chat" aria-haspopup="dialog"', tr('Discussion'), unread ? esc(tr('{n} nouveaux messages', { n: unread })) : tr('Réagir, écrire'), { badge: unread });
  if (!isHost()) {
    const wait = counting ? '' : '<p class="pl-wait" role="status">' + tr('En attente du départ par {v}…', { v: esc(client.room ? client.room.host : tr('l’hôte')) }) + '</p>';
    return wait + chat + actBtn('data-pl-open="friends" aria-haspopup="dialog"', tr('Inviter'), tr('Tes amis')) + actBtn('data-pl-leave', tr('Quitter le salon'), '');
  }
  const waiting = sum.waiting;
  const start = waiting.length > 0 && !counting
    ? actBtn('data-pl-start-now', ICON.play + esc(startWithoutText(waiting)), esc(tr('En attente de {v}', { v: waiting.join(', ') })), { cls: ' is-pri' })
    : actBtn('data-pl-start' + (counting ? ' disabled' : ''), ICON.play + esc(counting ? tr('Départ dans {left} s', { left }) : launchText(COUNTDOWN_DEFAULT_SEC)), esc(readyText(sum)), { cls: ' is-pri' });
  return start + actBtn('data-pl-open="settings" aria-haspopup="dialog"', tr('Réglages du salon'), esc(settingsSummary(client.settings))) + chat +
    actBtn('data-pl-change aria-haspopup="dialog"', tr('Changer de titre'), tr('Proposer un vote'));
}

function settingsPaneHTML() {
  if (!isHost()) return '';
  const s = client.settings;
  return paneHead('settings', tr('Réglages du salon'), tr('Changés pour tout le monde')) +
    '<div class="pl-sets">' + seg('control', tr('Qui contrôle la lecture'), CONTROL_OPTIONS, s.control) +
    seg('waitLate', tr('Attendre les retardataires'), WAIT_LATE_OPTIONS, s.waitLate) +
    seg('reactions', tr('Réactions à l’écran'), REACTION_OPTIONS, s.reactions) + '</div>';
}

function paneHTML(id: string, inner: string) {
  if (!inner) return '';
  return '<div class="pl-sheet" role="dialog" aria-modal="true" aria-labelledby="pl-pane-' + id + '" data-pl-pane="' + id + '"' + (sheet === id ? '' : ' hidden') + '>' + inner + '</div>';
}

function mainHTML() {
  const room = client.room;
  const list = client.participants;
  const sum = readySummary(list.map((p: Json) => (p.guest ? { ...p, ready: true, status: 'ready' } : p)));
  const max = room && room.maxParticipants ? room.maxParticipants : MAX_PARTICIPANTS_FALLBACK;
  const poster = room && room.poster ? cssUrl(safeTmdbImage(room.poster, 'w1280')) : '';
  const media = room ? room.media : null;
  const ep = media && media.type === 'series' && media.season != null ? ' · S' + media.season + ' É' + media.episode : '';
  const status = client.status === 'open' ? '' : '<p class="pl-conn" role="status">' + (client.status === 'closed' ? tr('Déconnecté du salon.') : tr('Connexion au salon… reprise automatique.')) + '</p>';
  const said = bubblesNow();
  const cards = list.map((p: Json) => participantCard(p, { me: myName(), host: isHost(), bubbles: said })).join('');
  const invite = '<li class="pl-card-wrap"><button type="button" class="pl-card is-invite" data-pl-invite-tile aria-label="' + tr('Inviter des amis') + '"><span class="pl-invite-plus">' + ICON.plus + '</span><span class="pl-card-name">' + tr('Inviter') + '</span></button></li>';
  return '<header class="pl-hero"' + (poster ? ' style="--pl-poster:' + poster.replace(/"/g, '&quot;') + '"' : '') + '>' +
    '<div class="pl-hero-top"><button type="button" class="pl-ico" data-pl-leave aria-label="' + tr('Quitter le salon') + '">' + ICON.back + '</button>' +
    '<span class="pl-pill"><span class="pl-dot" aria-hidden="true"></span>' + tr('Salon de {v} ·', { v: esc(room ? room.host : '…') }) + ' ' + (room && room.visibility === 'public' ? 'public' : tr('privé')) + '</span>' +
    '</div>' +
    '<div class="pl-hero-bot"><div class="pl-lb is-soft">' + tr('Watch party · salon d’attente') + '</div>' +
    '<h1 class="pl-title" id="pl-title" tabindex="-1">' + esc(room ? room.title : tr('Salon')) + esc(ep) + '</h1>' +
    '<p class="pl-sub">' + tr('Chacun lit avec sa propre source') + (room && room.language ? ' ' + tr('· {language} conseillé par l’hôte', { language: esc(String(room.language).toUpperCase()) }) : '') + '</p></div></header>' +
    '<section class="pl-body">' + status + '<div class="pl-cols"><div class="pl-col">' +
    '<div class="pl-row"><div class="pl-lb pl-grow">' + tr('Participants · {length} / {max}', { length: list.length, max }) + '</div><span class="pl-ready" aria-live="polite">' + esc(readyText(sum)) + '</span></div>' +
    '<ul class="pl-grid" aria-label="' + tr('Participants') + '">' + cards + invite + '</ul>' + prepNoteHTML() + sourceSummaryHTML() +
    '<div class="pl-acts">' + actionsHTML(sum) + '</div></div>' +
    (isHost() ? inviteCardHTML(qrLink, { tv: isTv(), canShare: typeof navigator.share === 'function', copied: linkCopied }) : '') + '</div></section>' +
    paneHTML('sources', sourcesHTML()) + paneHTML('settings', settingsPaneHTML()) + paneHTML('leave', isHost() ? leavePaneHTML() : '') + countdownHTML();
}

const roomLang = () => (client && client.room ? roomLangOf(client.room.language, '') : null);
const hostLabelOf = () => {
  if (!client || isHost()) return null;
  const h = client.participants.find((p: Json) => p.host);
  return h && h.quality ? h.quality : null;
};

const rowIds = new Map();
const rowKeys = new Map();
function rowIdOf(key: string) {
  let id = rowIds.get(key);
  if (!id) { id = 's' + (rowIds.size + 1); rowIds.set(key, id); rowKeys.set(id, key); }
  return id;
}

function sourceRows(): SourceRow[] {
  const ctx = webCompatContext();
  return buildSourceRows(src.views, {
    selectedKey: src.selected ? sourceKeyOf(src.selected) : '', hostLabel: hostLabelOf(), roomLanguage: roomLang(), order: src.order, max: Infinity,
    compat: (v) => { const w = webCompatOf(v, ctx); return w.level === 'ok' ? null : w.reason; },
  });
}

function sourceSummaryHTML() {
  if (prep.phase === 'idle') return '';
  const rows = sourceRows();
  const i = rows.findIndex((r) => r.selected);
  const r = i >= 0 ? rows[i] : null;
  const found = src.views.filter((v: Json) => v.playable).length;
  if (!r && !src.searching) return '';
  const body = r
    ? '<span class="pl-sum-main"><b>' + esc(r.label) + '</b>' + (r.meta ? ' <span class="pl-sum-meta">' + esc(r.meta) + '</span>' : '') +
      '<span class="pl-sum-sub">' + esc([r.provider, r.detail].filter(Boolean).join(' · ')) + '</span></span>' +
      '<span class="pl-sum-n">' + esc(tr('{i} sur {n} · OK pour tout voir', { i: i + 1, n: rows.length })) + '</span>'
    : '<span class="pl-sum-main"><b>' + esc(sourceSearchText(found, true)) + '</b></span>';
  return '<div class="pl-row"><div class="pl-lb pl-grow" id="pl-sum-t">' + tr('Ta source') + '</div></div>' +
    '<button type="button" class="pl-sum" data-pl-src-sum aria-haspopup="dialog" aria-labelledby="pl-sum-t"' + (r ? '' : ' disabled') + '>' +
    '<span class="pl-sum-arrow" aria-hidden="true">◀</span>' + body + '<span class="pl-sum-arrow" aria-hidden="true">▶</span></button>';
}

function sourcesHTML() {
  if (prep.phase === 'idle') return '';
  const lang = roomLang();
  const hostLabel = hostLabelOf();
  const rows = sourceRows();
  const found = src.views.filter((v: Json) => v.playable).length;
  if (!rows.length && !src.searching) return '';
  const hostLine = hostSourceLine(hostLabel);
  const roomName = client.room && client.room.language ? String(client.room.language).toUpperCase() : '';
  const warn = sourceLanguageWarning(src.selected, lang, roomName);
  const banner = !src.searching && noSourceInRoomLanguage(src.views, lang)
    ? '<p class="pl-src-banner" role="status"><span>' + tr('Aucune source en {v} pour l’instant.', { v: esc(roomName || tr('cette langue')) }) + '</span> <button type="button" class="pl-link-btn" data-pl-retry>' + tr('Réessayer la recherche') + '</button></p>'
    : '';
  const list = sourceListHTML(rows.filter((r) => matchesSourceFilter(r.label, srcFilter)), rowIdOf);
  return paneHead('sources', tr('Choisir ma source'), tr('Les autres gardent la leur')) +
    '<section class="pl-src" aria-labelledby="pl-src-t"><div class="pl-row"><div class="pl-lb pl-grow" id="pl-src-t">' + tr('Ma source') + '</div>' +
    '<span class="pl-src-status" role="status">' + esc(sourceSearchText(found, src.searching)) + '</span></div>' +
    (hostLine ? '<p class="pl-src-host">' + esc(hostLine) + '</p>' : '') + banner +
    sourceFiltersHTML(sourceFilters(rows.map((r) => r.label)), srcFilter) + '<div class="pl-src-list" role="radiogroup" aria-labelledby="pl-src-t">' + list + '</div>' +
    (warn ? '<p class="pl-src-warn" role="alert">' + esc(warn) + '</p>' : '') + '</section>';
}

function prepNoteHTML() {
  if (prep.phase === 'none') {
    return '<p class="pl-note" role="status">' + tr('Aucune source trouvée pour ce titre sur cet appareil.') + ' <button type="button" class="pl-link-btn" data-pl-retry>' + tr('Réessayer') + '</button></p>';
  }
  return '';
}

function countdownHTML() {
  const left = countdownLeft(client.countdownAt, sNow());
  if (left === null) return '';
  return '<div class="pl-count" role="status" aria-live="assertive"><div class="pl-count-n">' + left + '</div><div class="pl-count-t">' + tr('La lecture démarre…') + '</div></div>';
}

function feedHTML() {
  const items = feed.map((it) => (it.kind === 'sys' ? '<div class="pl-sys">' + esc(it.text) + '</div>' : chatItem(it.line, client.participants.find((p: Json) => p.username === it.line.from) || { username: it.line.from }, it.line.from === myName()))).join('');
  return (items || '<p class="pl-empty">' + tr('Aucun message pour l’instant.') + '</p>') + voteHTML(client.vote, { mine: myVote, host: isHost(), hostName: client.room ? client.room.host : tr('L’hôte') });
}

function sideBodyHTML() {
  return tab === 'friends' ? friendsListHTML('pl-friend') + inviteExtrasHTML() : feedHTML();
}

function inviteExtrasHTML() {
  return isHost() ? linkBoxHTML(client.participants.filter((p: Json) => p.guest).length, { copied: linkCopied, manual: manualLink }) : '';
}

function bubblesNow() {
  clearTimeout(bubbleTimer);
  bubbleTimer = 0;
  if (sheet === 'chat') return new Map<string, string>();
  const lines = feed.filter((f) => f.kind === 'chat').map((f) => f.line);
  const now = sNow();
  const { bubbles, next } = recentBubbles(lines, now);
  if (next !== null) bubbleTimer = window.setTimeout(renderSoon, Math.max(50, next - now + 50));
  return bubbles;
}

function paintSide() {
  if (!root) return;
  const body = root.querySelector('[data-pl-feed]');
  if (!body) return;
  const stick = body.scrollHeight - body.scrollTop - body.clientHeight < 60;
  body.innerHTML = sideBodyHTML(); // eslint-disable-line laststream/no-html-sink
  if (stick) body.scrollTop = body.scrollHeight;
  const side = root.querySelector<HTMLElement>('[data-pl-side]');
  if (side) side.hidden = sheet !== 'chat' && sheet !== 'friends';
  const title = root.querySelector<HTMLElement>('#pl-side-t');
  if (title) title.textContent = tab === 'friends' ? tr('Inviter des amis') : tr('Discussion');
  const chatOnly = root.querySelectorAll<HTMLElement>('[data-pl-chatonly]');
  chatOnly.forEach((el: HTMLElement) => { el.hidden = tab !== 'chat'; });
}

function paintMain() {
  if (!root || !client) return;
  const main = root.querySelector<HTMLElement>('[data-pl-main]');
  if (!main) return;
  const keep = main.contains(document.activeElement) ? focusKey(document.activeElement as HTMLElement) : '';
  const scroll = main.scrollTop;
  const paneScroll = main.querySelector<HTMLElement>('[data-pl-pane]:not([hidden])')?.scrollTop ?? 0;
  main.innerHTML = mainHTML(); // eslint-disable-line laststream/no-html-sink
  main.scrollTop = scroll;
  const pane = main.querySelector<HTMLElement>('[data-pl-pane]:not([hidden])');
  if (pane) pane.scrollTop = paneScroll;
  const qr = main.querySelector<HTMLElement>('[data-pl-qr-main]');
  if (qr && qrLink) qr.appendChild(qrSvg(qrLink, tr('QR code du lien d’invitation')));
  else if (qr && !qrTried) void showQr();
  if (keep) restoreFocus(main, keep);
}

function focusKey(el: HTMLElement) {
  for (const a of ['plSource', 'plSet', 'plStart', 'plStartNow', 'plCopy', 'plInviteTile', 'plChange', 'plLeave', 'plRetry', 'plSrcSum', 'plOpen', 'plClose', 'plSrcFilter', 'plShare']) {
    if (el.dataset && a in el.dataset) return '[data-' + a.replace(/[A-Z]/g, (c) => '-' + c.toLowerCase()) + ']' + (a === 'plSet' ? '[data-value="' + el.dataset.value + '"]' : a === 'plSource' ? '[data-key="' + String(el.dataset.key).replace(/["\\]/g, '\\$&') + '"]' : a === 'plOpen' ? '[data-pl-open="' + el.dataset.plOpen + '"]' : a === 'plSrcFilter' ? '[data-pl-src-filter="' + CSS.escape(String(el.dataset.plSrcFilter)) + '"]' : '');
  }
  return '';
}
function restoreFocus(main: HTMLElement, sel: string) {
  const target = main.querySelector<HTMLButtonElement>(sel);
  if (target && !target.disabled) target.focus({ preventScroll: true });
}

function render() {
  if (!root || !client) return;
  paintMain();
  paintSide();
}

function renderSoon() {
  if (renderQueued) return;
  renderQueued = true;
  const run = () => { renderQueued = false; render(); };
  if (typeof requestAnimationFrame === 'function') requestAnimationFrame(run); else setTimeout(run, 16);
}

const pushSys = (text: string) => { feed.push({ kind: 'sys', text, at: Date.now() }); feed = feed.slice(-200); };

function seedFeed() {
  feed = client.chat.map((line: Json) => ({ kind: 'chat', line, at: line.at }));
}

function applyChoice(opts: { defer?: boolean } = {}) {
  const c = client;
  if (!c || !c.room) return;
  const choice = currentChoice();
  const view = choice.view || bestSource(eligibleViews(src.views));
  src.selected = view;
  if (!view) return;
  const label = sourceLabel(view).slice(0, 40);
  prep = { phase: 'ready', quality: label };
  if (opts.defer) { declareSoon(); return; }
  if (src.declared === label) return;
  src.declared = label;
  c.sendReady(true, label);
  c.sendStatus('ready');
}

function eligibleViews(views: Json[]) {
  const req = roomRequest();
  const bad = req ? badSources(req.key + ':' + (req.season ?? '') + ':' + (req.episode ?? '')) : new Map();
  const good = views.filter((v: Json) => !bad.has(badSourceKey(v)));
  const usable = good.length ? good : views;
  const ctx = webCompatContext();
  const compatible = ctx.web ? usable.filter((v: Json) => webCompatOf(v, ctx).level === 'ok') : usable;
  return compatible.length ? compatible : views;
}

function currentChoice() {
  const c = client;
  const explicit = src.explicit ? src.views.find((v: Json) => sourceKeyOf(v) === src.explicit) : null;
  return chooseSource(explicit ? src.views : eligibleViews(src.views), { explicit, fingerprint: c.room.fingerprint, hostLabel: hostLabelOf(), roomLanguage: roomLang() });
}

function declareSoon() {
  clearTimeout(declareTimer);
  declareTimer = window.setTimeout(() => {
    declareTimer = 0;
    if (!client) return;
    applyChoice();
    if (isHost() && src.selected) partyBridge.announceSource(src.selected);
  }, DECLARE_DELAY_MS);
}

function chooseSourceKey(id: string) {
  const key = rowKeys.get(id);
  const view = key ? src.views.find((v: Json) => sourceKeyOf(v) === key) : null;
  if (!view || !client) return;
  src.explicit = key;
  applyChoice({ defer: true });
  renderSoon();
}

async function prepare() {
  const run = ++prepRun;
  const c = client;
  if (!c || !c.room) return;
  const alive = () => run === prepRun && client === c && root;
  prep = { phase: 'searching', quality: '' };
  src = { ...freshSources(), explicit: src.explicit, order: src.order, searching: true };
  c.sendReady(false, null);
  c.sendStatus('searching');
  const req = roomRequest();
  if (!req) { src.searching = false; prep = { phase: 'none', quality: '' }; renderSoon(); return; }
  const take = (loaded: Json) => { src.loaded = loaded; src.views = loaded.views; applyChoice(); renderSoon(); };
  try {
    let loaded = await loadSources(req);
    if (!alive()) return;
    take(loaded);
    for (let i = 0; i < SEARCH_POLL_MAX && loaded.pending.length && alive(); i++) {
      await new Promise((resolve) => setTimeout(resolve, SEARCH_POLL_MS));
      if (!alive()) return;
      loaded = await pollSources(req, loaded);
      if (!alive()) return;
      take(loaded);
    }
  } catch {}
  if (!alive()) return;
  src.searching = false;
  if (!src.selected) prep = { phase: 'none', quality: '' };
  renderSoon();
}

function roomRequest(): SourceRequest | null {
  const room = client && client.room;
  if (!room || room.media.tmdbId == null) return null;
  const type = room.media.type === 'series' ? 'tv' : 'movie';
  return { type, id: String(room.media.tmdbId), name: room.title, season: type === 'tv' ? room.media.season ?? 1 : null, episode: type === 'tv' ? room.media.episode ?? 1 : null, key: type + ':' + room.media.tmdbId };
}

function tickCountdown() {
  if (!root || !client) return;
  const left = countdownLeft(client.countdownAt, sNow());
  if (left === null) return;
  if (left <= 0) { launch(true); return; }
  renderSoon();
}

function syncCountdownTimer() {
  const counting = client && client.countdownAt !== null;
  if (counting) { countdownDue = client.countdownAt; countdownSeen = true; }
  if (counting && !countTimer) countTimer = window.setInterval(tickCountdown, 250);
  if (!counting && countTimer) { clearInterval(countTimer); countTimer = 0; }
}

function launch(hold: boolean) {
  if (launched || !client) return;
  launched = true;
  clearTimeout(declareTimer);
  declareTimer = 0;
  let choice = src.selected && src.loaded ? { view: src.selected, loaded: src.loaded } : null;
  if (choice && !src.explicit && (src.searching || src.loaded.pending.length) && currentChoice().motif === 'languageFallback') choice = null;
  closeLobby(true);
  togglePartyPanel(true);
  partyBridge.launchRoom(choice, { hold: !!hold }).catch((err) => {
    toast(err && err.code === 'media_unsupported' ? tr('Ce salon ne peut pas être lu depuis cette application.') : tr('Lancement de la lecture impossible.'));
  });
}

function bind(c: Json) {
  const on = (event: string, fn: (...args: Json[]) => void) => { offs.push(c.on(event, fn)); };
  on('welcome', () => {
    seedFeed();
    if (c.state && c.state.playing) { launch(false); return; }
    if (src.selected && src.explicit) { src.declared = ''; applyChoice(); } else void prepare();
    syncCountdownTimer();
    renderSoon();
  });
  on('participants', () => { applyChoice(); renderSoon(); });
  on('source', () => { applyChoice(); renderSoon(); });
  on('settings', () => renderSoon());
  on('countdown', (at: Json) => {
    if (at === null) {
      const due = countdownDue;
      countdownDue = null;
      if ((c.state && c.state.playing) || (due !== null && sNow() >= due - COUNTDOWN_TOLERANCE_MS)) { launch(true); return; }
      countdownSeen = false;
    }
    syncCountdownTimer();
    if (at !== null) pushSys(tr('Départ dans quelques secondes…'));
    renderSoon();
  });
  on('state', (st: Json) => { if (st && st.playing && c.countdownAt === null && c.status === 'open') launch(countdownSeen); });
  on('chat', (line: Json) => {
    if (feed.some((f) => f.kind === 'chat' && f.line.id === line.id)) return;
    feed.push({ kind: 'chat', line, at: line.at });
    if (sheet !== 'chat' && line.from !== myName()) unread += 1;
    renderSoon();
  });
  on('removed', ({ messageId }) => { feed = feed.filter((f) => !(f.kind === 'chat' && f.line.id === messageId)); renderSoon(); });
  on('event', (ev: Json) => {
    if (ev.kind === 'join') {
      const who = c.participants.find((p: Json) => p.username === ev.by);
      pushSys(ev.by + (who && who.guest ? ' ' + tr('a rejoint par le lien') : ' ' + tr('a rejoint le salon')));
    } else if (ev.kind === 'leave') pushSys(eventText(ev));
    renderSoon();
  });
  on('vote', (options: Json[]) => {
    if (options) lastVoteOptions = options;
    if (!options) myVote = '';
    renderSoon();
  });
  on('media', ({ media }) => {
    const won = lastVoteOptions.find((o) => o.tmdbId === media.tmdbId && (o.type === media.type));
    if (c.room && won) c.room = { ...c.room, title: won.title, poster: null };
    pushSys(tr('Le titre est maintenant « {v} »', { v: (won ? won.title : c.room ? c.room.title : '…') }));
    src = freshSources();
    void prepare();
    renderSoon();
  });
  on('host', () => renderSoon());
  on('status', () => {
    if (c.status === 'closed' && partyBridge.client !== c) { closeLobby(true); return; }
    renderSoon();
  });
  on('error', (code: string) => { const t = partyErrorText(code); if (t) toast(t); });
  on('end', (reason: string) => {
    toast(endReasonText(reason));
    closeLobby(false);
  });
}

function unbind() {
  offs.forEach((off) => off());
  offs = [];
}

function openSheet(name: string) {
  if (!root) return;
  if (sheet) closeSheet(false);
  sheet = name;
  if (name === 'chat' || name === 'friends') tab = name;
  if (name === 'chat') unread = 0;
  releaseSheet = pushLayer(() => { releaseSheet = null; closeSheet(true); });
  render();
  const pane = name === 'chat' || name === 'friends' ? root.querySelector<HTMLElement>('[data-pl-side]') : root.querySelector<HTMLElement>('[data-pl-pane="' + name + '"]');
  const first = pane && (pane.querySelector<HTMLElement>('[aria-checked="true"]:not(:disabled), [data-pl-quick], [data-pl-friend]:not(:disabled), [data-pl-copy]') ||
    pane.querySelector<HTMLElement>('button:not(:disabled):not([data-pl-close])'));
  if (first) first.focus({ preventScroll: true });
  if (pane) pane.classList.add('is-enter');
}

function closeSheet(refocus: boolean) {
  if (!sheet) return;
  const was = sheet;
  sheet = '';
  if (releaseSheet) { const r = releaseSheet; releaseSheet = null; r(); }
  render();
  if (!refocus || !root) return;
  const back = root.querySelector<HTMLElement>(was === 'sources' ? '[data-pl-src-sum]' : was === 'friends' ? '[data-pl-open="friends"], [data-pl-invite-tile]' : '[data-pl-open="' + was + '"]');
  if (back) back.focus({ preventScroll: true });
}

function stepSource(step: 1 | -1) {
  const rows = sourceRows();
  const sel = rows.find((r) => r.selected);
  const key = neighborKey(rows.map((r) => r.key), sel ? sel.key : '', step);
  if (key) chooseSourceKey(rowIdOf(key));
}

function mount() {
  root = document.createElement('div');
  root.className = 'pl';
  root.setAttribute('role', 'dialog');
  root.setAttribute('aria-modal', 'true');
  root.setAttribute('aria-labelledby', 'pl-title');
  root.setAttribute('data-over-player', '');
  root.innerHTML = shellHTML(); // eslint-disable-line laststream/no-html-sink
  document.body.appendChild(root);
  releaseBack = pushLayer(onBack);
  document.body.classList.add('has-party-lobby');
  root.addEventListener('click', onClick);
  root.addEventListener('submit', onSubmit);
  root.addEventListener('keydown', onKey);
  socialOff = socialSubscribe(() => { if (tab === 'friends') paintSide(); });
}

function onBack() {
  releaseBack = null;
  if (!root) return;
  if (isHost()) { releaseBack = pushLayer(onBack); openSheet('leave'); return; }
  leaveNow();
}

function closeLobby(keepClient: boolean) {
  if (releaseSheet) { releaseSheet(); releaseSheet = null; }
  sheet = '';
  srcFilter = '';
  unread = 0;
  qrLink = '';
  qrTried = false;
  clearTimeout(bubbleTimer);
  bubbleTimer = 0;
  if (releaseBack) { releaseBack(); releaseBack = null; }
  manualLink = '';
  clearTimeout(declareTimer);
  declareTimer = 0;
  clearInterval(countTimer);
  countTimer = 0;
  prepRun += 1;
  unbind();
  closePicker(false);
  if (socialOff) { socialOff(); socialOff = null; }
  if (root) { root.remove(); root = null; }
  document.body.classList.remove('has-party-lobby');
  partyBridge.lobby = false;
  if (!keepClient) { client = null; partyBridge.leave(); }
  else client = null;
  if (opener && opener.isConnected && !keepClient) opener.focus({ preventScroll: true });
  opener = null;
}

function pauseOtherPlayback() {
  const a = partyBridge.adapter ? partyBridge.adapter() : null;
  try { if (a && a.ready && a.engine && !a.engine.state().paused) a.engine.pause(); } catch {}
}

export async function openLobby(partyId: string, from?: Json) {
  if (isKidProfile() || !isServerMode()) return;
  const seq = ++openSeq;
  if (root) closeLobby(true);
  launched = false;
  countdownDue = null;
  countdownSeen = false;
  tab = 'chat';
  myVote = '';
  lastVoteOptions = [];
  invitedPids.clear();
  rowIds.clear();
  rowKeys.clear();
  prep = { phase: 'idle', quality: '' };
  src = freshSources();
  opener = from instanceof HTMLElement ? from : (document.activeElement instanceof HTMLElement ? document.activeElement : null);
  const current = partyBridge.client;
  let other = false;
  if (current && current.room && current.room.id === partyId && current.status !== 'closed') partyBridge.lobby = true;
  else {
    other = true;
    try {
      await partyBridge.connect(partyId, userStore.currentProfile().id, true);
    } catch (err) {
      if (seq !== openSeq) return;
      partyBridge.lobby = false;
      toast(err instanceof UserApiError && err.code === 'room_full' ? tr('Le salon est complet.') : tr('Impossible de rejoindre le salon.'));
      return;
    }
  }
  if (seq !== openSeq) return;
  client = partyBridge.client;
  if (!client) { partyBridge.lobby = false; return; }
  mount();
  if (other) pauseOtherPlayback();
  bind(client);
  if (client.you) {
    seedFeed();
    if (client.state && client.state.playing && client.countdownAt === null) { launch(false); return; }
    void prepare();
    syncCountdownTimer();
  }
  render();
  const first = root!.querySelector<HTMLElement>('[data-pl-start]:not(:disabled), [data-pl-start-now], [data-pl-open="chat"]') || root!.querySelector<HTMLElement>('#pl-title');
  if (first) first.focus({ preventScroll: true });
}

export async function createLobbyFor(req: Json, poster: string | null, visibility: Parameters<typeof partyBridge.createLobby>[2], from: Json, invite: string[] = []) {
  try {
    const room = await partyBridge.createLobby(req, poster || null, visibility);
    await openLobby(room.id, from);
    if (invite.length && (await partyBridge.waitForHost())) await inviteMany(room.id, invite);
  } catch (err) {
    void handlePartyCreateError(err, { retry: () => { void createLobbyFor(req, poster, visibility, from, invite); } });
  }
}

export async function inviteMany(roomId: string, pids: string[]) {
  if (!pids || !pids.length) return;
  const done = await Promise.all(pids.map((pid: string) => inviteInto(roomId, pid)));
  const n = done.filter(Boolean).length;
  if (n) toast(n === 1 ? tr('Invitation envoyée') : tr('{n} invitations envoyées', { n }));
}

let creating: Promise<Json> | null = null;
export async function inviteToParty(pid: string) {
  if (isKidProfile() || !isServerMode()) return;
  if (creating) await creating.catch(() => undefined);
  let c = partyBridge.client;
  if (!(c && c.room && partyBridge.isActive())) {
    const a = partyBridge.adapter ? partyBridge.adapter() : null;
    if (!partyBridge.available()) {
      toast(tr('Connecte-toi à ton compte Laststream pour lancer une watch party.'));
      return;
    }
    if (!a || !a.ready) {
      openPartyCreate(pid, createLobbyFor);
      return;
    }
    const run = (async () => {
      await partyBridge.create(a, 'private');
      return partyBridge.waitForHost();
    })();
    creating = run;
    let ready;
    try {
      ready = await run;
    } catch (err) {
      void handlePartyCreateError(err, { retry: () => { void inviteToParty(pid); } });
      return;
    } finally {
      if (creating === run) creating = null;
    }
    if (!ready) { toast(tr('Salon créé, mais la connexion a échoué.')); return; }
    c = partyBridge.client;
  }
  if (!c || !c.room) return;
  if (await inviteInto(c.room.id, pid)) toast(tr('Invitation envoyée'));
}

function openPicker() {
  if (!root || !isHost()) return;
  const room = client.room;
  const first = room && room.media.tmdbId != null ? [{ type: room.media.type, tmdbId: room.media.tmdbId, title: room.title }] : [];
  openVotePicker(root, first, (options) => {
    if (!client.openVote(options)) return false;
    openSheet('chat');
    return true;
  });
}

async function copyInvite() {
  if (linkBusy || !isHost()) return;
  linkBusy = true;
  try {
    const inv = await partyBridge.createInvite(false);
    const url = joinLinkOf(shareBase(), inv.roomId, inv.token);
    if (await copyToClipboard(url)) {
      manualLink = '';
      linkCopied = true;
      clearTimeout(copiedTimer);
      copiedTimer = window.setTimeout(() => { linkCopied = false; renderSoon(); }, 2000);
      toast(tr('Lien d’invitation copié'));
    } else {
      manualLink = url;
      toast(tr('Copie automatique impossible : le lien est affiché, copie-le à la main.'), { ms: 6000 });
    }
  } catch {
    toast(tr('Invitation impossible pour le moment.'));
  }
  linkBusy = false;
  renderSoon();
}

async function showQr() {
  if (linkBusy || !isHost()) return;
  linkBusy = true;
  qrTried = true;
  try {
    const inv = await partyBridge.createInvite(false);
    qrLink = joinLinkOf(shareBase(), inv.roomId, inv.token);
  } catch {}
  linkBusy = false;
  renderSoon();
}

function shareInvite(app: string) {
  const text = tr('Rejoins-moi pour regarder {title} sur Laststream', { title: client.room ? client.room.title : '' });
  const url = shareUrl(app, qrLink, text);
  if (url) { window.open(url, isAndroidApp() ? '_system' : '_blank', 'noopener'); return; }
  if (app === 'native' && typeof navigator.share === 'function') { navigator.share({ title: text, url: qrLink }).catch(() => {}); return; }
  void copyInvite();
}

function askLeave() {
  if (isHost()) { openSheet('leave'); return; }
  leaveNow();
}
function leaveNow() {
  const host = isHost();
  closeLobby(false);
  toast(host ? tr('Salon fermé') : tr('Tu as quitté le salon'));
}

function onClick(e: MouseEvent) {
  const t = e.target instanceof Element ? e.target : null;
  if (!t || !client) return;
  if (t.closest<HTMLElement>('[data-pl-leave-ok]')) { leaveNow(); return; }
  if (t.closest<HTMLElement>('[data-pl-leave]')) { askLeave(); return; }
  const share = t.closest<HTMLElement>('[data-pl-share]');
  if (share) { shareInvite(share.dataset.plShare as string); return; }
  const open = t.closest<HTMLElement>('[data-pl-open]');
  if (open) { openSheet(open.dataset.plOpen as string); return; }
  if (t.closest<HTMLElement>('[data-pl-invite-tile]')) { openSheet('friends'); return; }
  if (t.closest<HTMLElement>('[data-pl-src-sum]')) { openSheet('sources'); return; }
  const filter = t.closest<HTMLElement>('[data-pl-src-filter]');
  if (filter) { srcFilter = filter.dataset.plSrcFilter ?? ''; render(); return; }
  if (t.closest<HTMLElement>('[data-pl-close]')) { closeSheet(true); return; }
  const quick = t.closest<HTMLElement>('[data-pl-quick]');
  if (quick) { client.sendChat(quick.dataset.plQuick, partyBridge.position()); return; }
  if (t.closest<HTMLElement>('[data-pl-copy]')) { void copyInvite(); return; }
  const source = t.closest<HTMLElement>('[data-pl-source]');
  if (source) { chooseSourceKey(source.dataset.key as string); return; }
  if (t.closest<HTMLElement>('[data-pl-retry]')) { void prepare(); renderSoon(); return; }
  if (t.closest<HTMLElement>('[data-pl-start]')) { client.startPlayback(COUNTDOWN_DEFAULT_SEC); return; }
  if (t.closest<HTMLElement>('[data-pl-start-now]')) { client.startPlayback(1); return; }
  if (t.closest<HTMLElement>('[data-pl-change]')) { closeSheet(false); openPicker(); return; }
  const set = t.closest<HTMLElement>('[data-pl-set]');
  if (set && isHost()) { client.sendSettings({ [set.dataset.plSet as string]: set.dataset.value }); return; }
  const emoji = t.closest<HTMLElement>('[data-pl-emoji]');
  if (emoji) { client.sendReact(emoji.dataset.plEmoji, partyBridge.position()); return; }
  const vote = t.closest<HTMLElement>('[data-pl-vote]');
  if (vote) { myVote = vote.dataset.plVote as string; client.castVote(myVote); renderSoon(); return; }
  if (t.closest<HTMLElement>('[data-pl-vote-close]')) { client.closeVote(); return; }
  const friend = t.closest<HTMLElement>('[data-pl-friend]');
  if (friend) {
    const pid = friend.dataset.plFriend as string;
    (friend as HTMLButtonElement).disabled = true;
    void inviteInto(client.room.id, pid).then(() => paintSide());
    return;
  }
  const kick = t.closest<HTMLElement>('[data-pl-kick]');
  if (kick) { if (window.confirm(tr('Exclure {plKick} du salon ?', { plKick: kick.dataset.plKick }))) client.kick(kick.dataset.plKick); return; }
  const host = t.closest<HTMLElement>('[data-pl-host]');
  if (host) { if (window.confirm(tr('Céder le rôle d’hôte à {plHost} ?', { plHost: host.dataset.plHost }))) client.transfer(host.dataset.plHost); return; }
}

function onSubmit(e: Event) {
  const f = e.target;
  if (!(f instanceof HTMLFormElement) || !client) return;
  e.preventDefault();
  if (f.matches('[data-pl-send]')) {
    const input = (f.elements as Json).text;
    if (client.sendChat(input.value, partyBridge.position())) input.value = '';
    return;
  }
}

function onKey(e: KeyboardEvent) {
  e.stopPropagation();
  if (e.key === 'Escape' && pickerOpen()) { closePicker(); return; }
  if (e.key === 'Escape' && sheet) { e.preventDefault(); closeSheet(true); return; }
  const vertical = e.key === 'ArrowUp' || e.key === 'ArrowDown';
  if (!vertical && e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
  const t = e.target instanceof Element ? e.target : null;
  if (t && !vertical && t.closest('[data-pl-src-sum]')) { e.preventDefault(); if (!e.repeat) stepSource(e.key === 'ArrowRight' ? 1 : -1); return; }
  groupArrow(e, t, vertical);
}

let inviteOff: (() => void) | null = null;
function listenInvites() {
  if (inviteOff) return;
  inviteOff = onPartyInvite((ev) => {
    if (isKidProfile()) return;
    toast(tr('{full} t’invite à rejoindre « {title} »', { full: ev.from.handle.full, title: ev.title }), { ms: 9000, action: { label: tr('Rejoindre'), run: () => { void openLobby(ev.partyId); } } });
  });
}

registerSocialHook('inviteToParty', (pid) => { void inviteToParty(pid); });
registerSocialHook('openPartyLobby', (partyId) => { void openLobby(partyId); });
listenInvites();

let lobbyPid = auth.profile ? auth.profile.id : '';
onAuthChange(() => {
  const pid = auth.profile ? auth.profile.id : '';
  if (pid === lobbyPid) return;
  lobbyPid = pid;
  if (root || partyBridge.client) closeLobby(false);
});

export const isLobbyOpen = () => root !== null;
