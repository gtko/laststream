import type { Json } from '../data/lt';
import { isKidProfile } from '../data/auth';
import { partyVisibilityChoices, partyBridge } from '../party/bridge';
import { endReasonText, joinLinkOf } from '../party/join';
import { CONTROL_OPTIONS, eventText, formatTimecode, initialsOf, isPlaybackEvent, REACTION_OPTIONS, STAGE_EMOJIS, syncText, WAIT_LATE_OPTIONS } from '../party/lobbyModel';
import { partyReactLimit } from '../party/reactLimit';
import { CHAT_MAX_CHARS, DEFAULT_SETTINGS, PARTY_WAIT_MAX_MS, partyErrorText } from '../party/protocol';
import { UserApiError } from '../data/userApi';
import { toast } from './dom';
import { LI } from '../player/icons';
import { requestWake } from '../player/idle';
import { shareBase } from './invites';
import { copyToClipboard, esc } from './util';
import { avatarAttrs } from './avatar-art';
import { friendPickerHTML, friendsListHTML, invitedPids, inviteInto } from './partyfriends';
import { safeTmdbImage } from './safeImg';
import { handlePartyCreateError } from './partyerrors';
import { t as tr } from '../i18n';

let rootEl: HTMLElement | null = null;
let panel: HTMLElement | null = null;
let floats: HTMLElement | null = null;
let getAdapter = (): Json => null;
let attached: Json = null;
let open = false;
let chatDraft = '';
let lastInviteUrl = '';
let createdHere = false;
let creating = false;
let compatShown = '';
let inviteCopied = false;
let copiedTimer = 0;
let chatOpen = true;
let menuOpen = false;
let unread = 0;
let replaying = false;
let stickBottom = false;
let renderQueued = false;
let composing = false;
let renderDeferred = false;
let band: HTMLElement | null = null;
let eventEl: HTMLElement | null = null;
let eventTimer = 0;
let sysLines: Json[] = [];
let tickTimer = 0;
let offBridge: (() => void) | null = null;
let listenersAc: AbortController | null = null;

const CLOSE_BTN = '<button type="button" class="wp-close" data-wp-close aria-label="' + tr('Fermer le panneau') + '">' + LI.close + '</button>';
const fmtRate =(bps: number) => (bps / 1048576).toFixed(1).replace('.', ',') + ' Mo/s';
const guestCount = (c: Json) => c.participants.filter((p: Json) => p.guest).length;

function rateHTML() {
  const c = partyBridge.client;
  const n = c ? guestCount(c) : 0;
  const guests = '<span data-wp-guests>' + n + '</span> ' + tr('invité') + (n > 1 ? 's' : '');
  if (partyBridge.relayRefused()) {
    return '<span class="wp-rate-warn" title="' + tr('Ce lien ne peut pas être partagé depuis le navigateur : les invités ne reçoivent pas la vidéo.') + '">' + tr('Partage bloqué') + '</span> · ' + guests;
  }
  if (partyBridge.relayUnavailable()) {
    return '<span class="wp-rate-warn" title="' + tr('Cette source (torrent ou lien protégé) ne peut pas être envoyée aux invités par lien : choisis une source débridée ou un lien direct.') + '">' + tr('Partage impossible avec cette source') + '</span> · ' + guests;
  }
  const s = partyBridge.relayStats();
  if (!s && n === 0) return tr('Chacun lit avec sa propre source');
  return (s ? '↑ ' + fmtRate(s.rateBps) : tr('Partage inactif')) + ' · ' + guests;
}

function compatHTML() {
  const warn = partyBridge.guestWarning();
  return warn
    ? '<div class="wp-banner" role="status"><span>' + esc(warn) + '</span>' +
      '<button type="button" class="wp-link" data-wp-compat>' + tr('Passer à une source compatible') + '</button></div>'
    : '';
}

function inviteHTML() {
  const compat = compatHTML();
  compatShown = compat;
  return '<section class="wp-invite wp-card"><h4 class="wp-sub">' + tr('Lien d’invitation') + '</h4>' +
    (lastInviteUrl ? '<input type="text" class="wp-invite-link" data-wp-invite-link readonly value="' + esc(lastInviteUrl) + '" aria-label="' + tr('Lien d’invitation') + '">' : '') +
    '<div class="wp-invite-btns"><button type="button" class="wp-btn is-pri' + (inviteCopied ? ' is-done' : '') + '" data-wp-invite>' +
    (inviteCopied ? tr('Copié') : tr('Copier le lien d’invitation')) + '</button>' +
    '<button type="button" class="wp-btn" data-wp-newlink title="' + tr('L’ancien lien cesse de fonctionner ; les invités déjà dans le salon restent') + '">' + tr('Nouveau lien') + '</button></div>' +
    '<p class="wp-rate" data-wp-relay title="' + tr('Chaque invité consomme ~ le débit du fichier en envoi depuis votre connexion.') + '">' + rateHTML() + '</p>' +
    '<div class="wp-compat" data-wp-compatbox>' + compat + '</div></section>';
}

export const roomLink = (id: string) => shareBase().replace(/\/+$/, '') + '/#/party/' + encodeURIComponent(id);

const STATE_TEXT = new Map([['ready', tr('Prêt')], ['buffering', tr('Tampon')], ['no-audio', tr('Sans son')], ['unplayable', tr('Illisible')]]);

export function participantState(p: Json, verdicts = new Map()) {
  if (p.state && STATE_TEXT.has(p.state)) return p.state;
  const v = verdicts.get(p.username);
  return v === 'unplayable' || v === 'no-audio' ? v : 'ready';
}

export function avatarIsLight(color: string) {
  const m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(String(color ?? '').trim());
  const hex = m ? m[1] : '94a3b8';
  const full = hex.length === 3 ? [...hex].map((ch) => ch + ch).join('') : hex;
  const lin = [0, 2, 4].map((i) => {
    const v = parseInt(full.slice(i, i + 2), 16) / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  const lum = 0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2];
  return (lum + 0.05) / 0.0545 > 1.05 / (lum + 0.05);
}

const avatarHTML = (p: Json) => '<span class="wp-av' + (avatarIsLight(p.avatarColor) ? ' is-light' : '') + '"' + avatarAttrs(p.avatar, p.avatarColor) +
  ' aria-hidden="true"><span class="wp-av-ini">' + esc(initialsOf(p.username, !!p.guest)) + '</span></span>';

export function participantsHTML(list: Json[], you: Json, youHost: boolean, verdicts = new Map(), waitWho: string[] = []) {
  return list.map((p: Json) => {
    const me = you && p.username === you.username;
    const tools = youHost && !me
      ? '<span class="wp-tools"><button type="button" class="wp-mini" data-wp-mute="' + esc(p.username) + '" data-muted="' + (p.muted ? '1' : '0') + '">' + (p.muted ? tr('Rétablir') : tr('Muet')) + '</button>' +
        '<button type="button" class="wp-mini" data-wp-host="' + esc(p.username) + '" title="' + tr('Céder le rôle d’hôte') + '">' + tr('Hôte') + '</button>' +
        '<button type="button" class="wp-mini wp-danger" data-wp-kick="' + esc(p.username) + '">' + tr('Exclure') + '</button></span>'
      : '';
    const state = waitWho.includes(p.username) ? 'buffering' : participantState(p, verdicts);
    const label = STATE_TEXT.get(state);
    return '<li class="wp-user">' + avatarHTML(p) + '<span class="wp-name">' + esc(p.username) + (me ? ' (toi)' : '') + '</span>' +
      (p.host ? '<em class="wp-badge">' + tr('Hôte</em>') : '') + (p.muted ? '<em class="wp-badge wp-badge-muted">' + tr('Muet</em>') : '') +
      '<span class="wp-state is-' + state + '" role="img" aria-label="' + label + '" title="' + label + '"></span>' + tools + '</li>';
  }).join('');
}

export function timeHTML(at: number) {
  if (typeof at !== 'number' || !Number.isFinite(at)) return '';
  const d = new Date(at);
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return '<time class="wp-time" datetime="' + esc(d.toISOString()) + '">' + hh + ':' + mm + '</time>';
}

export function stampHTML(l: Json) {
  if (l && typeof l.pos === 'number' && Number.isFinite(l.pos)) {
    return '<time class="wp-time is-film" title="' + tr('Position dans le film') + '">' + esc(formatTimecode(l.pos)) + '</time>';
  }
  return timeHTML(l && l.at);
}

export function chatHTML(lines: Json[], you: Json, people: Json[] = []) {
  if (!lines.length) return '<p class="wp-empty">' + tr('Aucun message pour l’instant.') + '</p>';
  return lines.map((l: Json) => {
    if (l.sys) return '<p class="wp-sys">' + esc(l.text) + '</p>';
    const mine = you && l.from === you.username;
    const who = people.find((p) => p.username === l.from) || { username: l.from };
    return '<p class="wp-line' + (mine ? ' is-mine' : '') + '" data-wp-line="' + esc(l.id) + '">' + avatarHTML(who) +
      '<span class="wp-body"><b>' + esc(mine ? tr('Moi') : l.from) + '</b> ' + stampHTML(l) + '<span class="wp-text">' + esc(l.text) + '</span></span>' +
      (mine ? '' : '<button type="button" class="wp-flag" data-wp-report="' + esc(l.id) + '" aria-label="' + tr('Signaler ce message') + '" title="' + tr('Signaler') + '">⚑</button>') + '</p>';
  }).join('');
}

function chatLines(c: Json) {
  if (!sysLines.length) return c.chat;
  return [...c.chat, ...sysLines].sort((a, b) => (a.at || 0) - (b.at || 0));
}

function waitInnerHTML(w: Json) {
  if (!w) return '';
  return '<span class="wp-spin" aria-hidden="true"></span>' +
    '<span class="wp-wait-txt" role="status">' + tr('En attente de <b>{v}</b>…', { v: esc(w.who.join(', ')) }) + '</span>' +
    '<span class="wp-countdown" aria-hidden="true" data-wp-countdown>' + countdownText(w) + '</span>';
}

function remainingMs(w: Json) {
  const max = Number.isFinite(w.maxMs) && w.maxMs > 0 ? w.maxMs : PARTY_WAIT_MAX_MS;
  const c = partyBridge.client;
  const now = c && typeof c.serverNow === 'function' ? c.serverNow() : Date.now();
  const left = w.since + max - now;
  return Number.isFinite(left) ? Math.min(max, Math.max(0, left)) : max;
}
const countdownText = (w: Json) => Math.ceil(remainingMs(w) / 1000) + ' s';

function chatHeadHTML() {
  const badge = !chatOpen && unread > 0 ? '<span class="wp-unread" data-wp-unread>' + (unread > 1 ? tr('{unread} nouveaux messages', { unread }) : tr('1 nouveau message')) + '</span>' : '';
  return '<button type="button" class="wp-sub wp-chat-toggle" data-wp-chat-toggle aria-expanded="' + (chatOpen ? 'true' : 'false') + '" aria-controls="wp-chat-body">' +
    tr('Chat') + badge + '<span class="wp-caret" aria-hidden="true">' + (chatOpen ? '▾' : '▸') + '</span></button>';
}

function friendsHTML(c: Json) {
  if (isKidProfile() || !c.room || (c.you && c.you.guest)) return '';
  return '<section class="wp-sec" data-wp-friends><h4 class="wp-sub">' + tr('Inviter des amis') + '</h4>' + friendsListHTML('wp-friend') + '</section>';
}

function settingsHTML(c: Json) {
  const s = { ...DEFAULT_SETTINGS, ...c.settings };
  const group = (name: string, label: string, options: readonly (readonly [string, string])[]) => '<div class="wp-set"><span class="wp-set-l">' + label + '</span><div class="wp-seg" role="radiogroup" aria-label="' + label + '">' +
    options.map(([v, t]) => '<button type="button" role="radio" aria-checked="' + (s[name] === v ? 'true' : 'false') + '" class="' + (s[name] === v ? 'on' : '') + '" data-wp-set="' + name + '" data-value="' + v + '">' + esc(t) + '</button>').join('') + '</div></div>';
  return '<details class="wp-more-box" data-wp-settings><summary>' + tr('Réglages du salon') + '</summary>' +
    group('control', tr('Qui contrôle la lecture'), CONTROL_OPTIONS) + group('waitLate', tr('Attendre les retardataires'), WAIT_LATE_OPTIONS) + group('reactions', tr('Réactions à l’écran'), REACTION_OPTIONS) + '</details>';
}

function createHTML() {
  const kid = isKidProfile();
  const choices = partyVisibilityChoices(kid);
  const a = getAdapter();
  const ready = !!(a && a.ready);
  const name = a && a.req && a.req.name ? String(a.req.name) : tr('Ce titre');
  const poster = a ? safeTmdbImage(a.poster, 'w185') : null;
  const kind = a && a.req && a.req.type === 'tv' ? tr('Série') : tr('Film');
  const opt = (value: string, label: string, hint: string, on: boolean) => '<label class="wp-vopt"><input type="radio" name="vis" value="' + value + '"' + (on ? ' checked' : '') + '><span><b>' + esc(label) + '</b><i>' + esc(hint) + '</i></span></label>';
  const friends = friendPickerHTML();
  return '<div class="wp-cbar"><h3 class="wp-title">' + tr('Watch party') + '</h3>' + CLOSE_BTN + '</div>' +
    '<form class="wp-cform" data-wp-create><div class="wp-cbody">' +
    '<div class="wp-card wp-title-card">' + (poster ? '<span class="wp-poster-sm"><img src="' + esc(poster) + '" alt=""></span>' : '<span class="wp-poster-sm is-empty" aria-hidden="true"></span>') +
    '<span class="wp-title-t"><span class="wp-lb">' + tr('En cours de lecture') + '</span><b>' + esc(name) + '</b><span class="wp-sub-t">' + tr('{kind} · chacun lit avec sa propre source', { kind }) + '</span></span></div>' +
    '<fieldset class="wp-fs"><legend class="wp-lb">' + tr('Qui peut rejoindre') + '</legend><div class="wp-vopts">' +
    opt('private', tr('Privé'), kid ? tr('Profil enfant : salon privé uniquement') : tr('Amis invités'), true) +
    (choices.includes('public') ? opt('public', tr('Public'), tr('Listé dans « Watch parties »'), false) : '') + '</div></fieldset>' +
    (friends ? '<div class="wp-sec"><div class="wp-lb">' + tr('Inviter des amis') + '</div>' + friends + '</div>' : '') +
    '</div><div class="wp-cfoot">' +
    '<p class="wp-msg" data-wp-msg role="status">' + (ready ? '' : tr('Attends que la lecture démarre pour créer le salon.')) + '</p>' +
    '<button type="submit" class="wp-btn is-pri is-lg"' + (ready && !creating ? '' : ' disabled') + '>' + tr('Créer le salon') + '</button>' +
    '<p class="wp-fine">' + tr('Un lien d’invitation est copié à la création. Chacun lit avec sa propre source : aucun flux vidéo n’est partagé.') + '</p></div></form>';
}

function roomHTML(c: Json) {
  const you = c.you;
  const host = !!(you && you.host);
  const inviter = host || createdHere;
  const status = c.status === 'open' ? '' : '<p class="wp-status" role="status">' + (c.status === 'closed' ? tr('Déconnecté du salon.') : tr('Connexion au salon… reprise automatique.')) + '</p>';
  const room = c.room;
  const wait = c.waiting && Array.isArray(c.waiting.who) && c.waiting.who.length ? c.waiting : null;
  const hostName = (c.participants.find((p: Json) => p.host) || {}).username;
  const menu =
    '<section class="wp-menu" id="wp-menu" data-wp-menubox aria-label="' + tr('Réglages du salon') + '"' + (menuOpen ? '' : ' hidden') + '>' +
    '<div class="wp-sec"><h4 class="wp-sub">' + tr('Participants · {length}', { length: c.participants.length }) + '</h4><ul class="wp-users" data-wp-users>' + participantsHTML(c.participants, you, host, partyBridge.guestVerdicts(), wait ? wait.who : []) + '</ul></div>' +
    (inviter ? inviteHTML() : '') + friendsHTML(c) + (host ? settingsHTML(c) : '') +
    (host ? '' : '<p class="wp-note">' + tr('La lecture est partagée : pause, reprise et sauts valent pour tout le salon. Seul l’hôte change d’épisode.') + '</p>') +
    '<div class="wp-actions">' + (inviter ? '' : '<button type="button" class="wp-btn" data-wp-copy>' + tr('Copier le lien') + '</button>') +
    '<button type="button" class="wp-btn" data-wp-leave>' + tr('Quitter') + '</button>' +
    (host ? '<button type="button" class="wp-btn is-danger" data-wp-end>' + tr('Terminer pour tous') + '</button>' : '') + '</div>' +
    '</section>';
  const muted = !!(you && you.muted);
  const hostPerson = c.participants.find((p: Json) => p.host);
  return '<div class="wp-head">' + (hostPerson ? avatarHTML(hostPerson).replace('class="wp-av', 'class="wp-av wp-head-av') : '') +
    '<div class="wp-head-t"><h3 class="wp-title">' + esc(hostName ? tr('Salon de {hostName}', { hostName }) : tr('Salon')) + '</h3>' +
    '<p class="wp-film">' + esc(room ? room.title : '') + '</p></div>' +
    '<button type="button" class="wp-head-btn wp-head-menu" data-wp-menu aria-label="' + tr('Réglages du salon') + '" aria-expanded="' + (menuOpen ? 'true' : 'false') + '" aria-controls="wp-menu">' +
    '<svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="5" cy="12" r="2"/><circle cx="12" cy="12" r="2"/><circle cx="19" cy="12" r="2"/></svg></button>' + CLOSE_BTN + '</div>' +
    '<div class="wp-subrow"><span class="wp-vis">' + (room && room.visibility === 'public' ? tr('Public') : tr('Privé')) + '</span><span class="wp-hint">' + tr('Chacun lit avec sa propre source') + '</span>' +
    (inviter ? '<button type="button" class="wp-head-btn wp-head-invite" data-wp-open-invite>' + tr('Inviter') + '</button>' : '') + '</div>' + status +
    menu +
    '<div class="wp-wait" data-wp-wait' + (wait ? '' : ' hidden') + '>' + waitInnerHTML(wait) + '</div>' +
    '<div class="wp-chatsec">' + chatHeadHTML() +
    '<div class="wp-chat-body" id="wp-chat-body" data-wp-chat-body' + (chatOpen ? '' : ' hidden') + '>' +
    '<div class="wp-chat" data-wp-chat role="log" aria-live="polite">' + chatHTML(chatLines(c), you, c.participants) + '</div>' +
    '<div class="wp-foot">' +
    '<div class="wp-react" role="group" aria-label="' + tr('Réactions') + '">' + STAGE_EMOJIS.map((e) => '<button type="button" data-wp-react="' + e + '" aria-label="' + tr('Réaction {e}', { e }) + '">' + e + '</button>').join('') + '</div>' +
    '<form class="wp-send" data-wp-send><input type="text" name="text" maxlength="' + CHAT_MAX_CHARS + '" autocomplete="off" aria-label="' + tr('Message') + '" placeholder="' + (muted ? tr('Tu es muet') : tr('Écrire… (Entrée pour envoyer)')) + '"' + (muted ? ' disabled' : '') + ' value="' + esc(chatDraft) + '">' +
    '<span class="wp-chars" data-wp-chars>' + chatDraft.length + '/' + CHAT_MAX_CHARS + '</span>' +
    '<button type="submit" class="btn btn-primary btn-sm" aria-label="' + tr('Envoyer') + '"' + (muted ? ' disabled' : '') + '>' + tr('Envoyer') + '</button></form></div>' +
    '</div></div>';
}

function render() {
  if (!panel) return;
  panel.hidden = !open;
  (rootEl as HTMLElement).classList.toggle('has-party-panel', open);
  renderBand();
  if (!open) return;
  const c = partyBridge.client;
  const typing = panel.contains(document.activeElement) && (document.activeElement as HTMLInputElement).name === 'text';
  if (typing && composing) { renderDeferred = true; return; }
  renderDeferred = false;
  const caret = typing ? [(document.activeElement as HTMLInputElement).selectionStart, (document.activeElement as HTMLInputElement).selectionEnd] : null;
  if (typing) chatDraft = (document.activeElement as HTMLInputElement).value;
  const chatBox = panel.querySelector('[data-wp-chat]');
  const keepScroll = stickBottom || (chatBox ? chatBox.scrollHeight - chatBox.scrollTop - chatBox.clientHeight < 40 : true);
  stickBottom = false;
  panel.innerHTML = (c && c.status !== 'idle' ? roomHTML(c) : createHTML()) + // eslint-disable-line laststream/no-html-sink
    (partyBridge.endReason ? '<p class="wp-msg" role="alert">' + esc(endReasonText(partyBridge.endReason)) + '</p>' : '') +
    (partyBridge.lastError ? '<p class="wp-msg" role="alert">' + esc(partyBridge.lastError) + '</p>' : '');
  const box = panel.querySelector('[data-wp-chat]');
  if (box && keepScroll) box.scrollTop = box.scrollHeight;
  if (typing) {
    const input = panel.querySelector<HTMLInputElement>('input[name="text"]');
    if (input) { input.focus(); try { input.setSelectionRange(caret![0] ?? input.value.length, caret![1] ?? input.value.length); } catch {} }
  }
}

function renderSoon() {
  if (renderQueued) return;
  renderQueued = true;
  const run = () => { renderQueued = false; render(); };
  if (typeof requestAnimationFrame === 'function') requestAnimationFrame(run);
  else setTimeout(run, 16);
}

function onChatLine(c: Json, line: Json) {
  const me = c.you ? c.you.username : null;
  if (!replaying && !chatOpen && line.from !== me) unread += 1;
  renderSoon();
}

function setMenu(on: boolean, refocus?: boolean, focusSel?: string) {
  menuOpen = on;
  render();
  if (!panel) return;
  if (on && focusSel) {
    const el = panel.querySelector<HTMLElement>(focusSel);
    if (el) { el.scrollIntoView({ block: 'nearest' }); el.focus(); }
  } else if (refocus) {
    const b = panel.querySelector<HTMLElement>('[data-wp-menu]');
    if (b) b.focus();
  }
}

function onKeyDown(e: Json) {
  if (e.key !== 'Escape') return;
  if (menuOpen) {
    e.stopPropagation();
    e.preventDefault();
    setMenu(false, true);
    return;
  }
  if (e.target instanceof HTMLElement && e.target.matches('input, textarea')) {
    e.stopPropagation();
    e.preventDefault();
    e.target.blur();
  }
}

function toggleChat() {
  chatOpen = !chatOpen;
  if (chatOpen) { unread = 0; stickBottom = true; }
  render();
}

function updateChars() {
  if (!panel) return;
  const input = panel.querySelector<HTMLInputElement>('input[name="text"]');
  const counter = panel.querySelector('[data-wp-chars]');
  if (input && counter) counter.textContent = input.value.length + '/' + CHAT_MAX_CHARS;
}

function onInput(e: Json) {
  const f = e.target;
  if (!(f instanceof HTMLInputElement) || f.name !== 'text' || !f.closest('[data-wp-send]')) return;
  chatDraft = f.value;
  updateChars();
}

function updateCountdown() {
  if (!panel || !open) return;
  const el = panel.querySelector('[data-wp-countdown]');
  const w = partyBridge.client ? partyBridge.client.waiting : null;
  if (el && w) el.textContent = countdownText(w);
}

function floatReaction(c: Json, r: Json) {
  if (!floats) return;
  const mode = (c.settings && c.settings.reactions) || 'float';
  if (mode === 'off') return;
  const by = r.by || r.user;
  const who = (c.participants || []).find((p: Json) => p.username === by) || { username: by };
  const s = document.createElement('span');
  s.className = 'wp-float ps-float' + (mode === 'discreet' ? ' is-discreet' : '');
  s.style.left = 8 + Math.random() * 80 + '%';
  s.title = by;
  s.innerHTML = avatarHTML(who).replace('class="wp-av', 'class="wp-av ps-float-av') + '<span class="ps-float-e"></span>'; // eslint-disable-line laststream/no-html-sink
  s.querySelector('.ps-float-e')!.textContent = r.emoji;
  floats.appendChild(s);
  setTimeout(() => s.remove(), 3200);
}

function showEvent(c: Json, ev: Json) {
  if (!eventEl || !isPlaybackEvent(ev.kind)) return;
  const who = (c.participants || []).find((p: Json) => p.username === ev.by) || { username: ev.by };
  eventEl.innerHTML = avatarHTML(who) + '<span class="ps-event-t"></span>'; // eslint-disable-line laststream/no-html-sink
  eventEl.querySelector('.ps-event-t')!.textContent = tr('{ev} · pour tout le monde', { ev: eventText(ev) });
  eventEl.hidden = false;
  requestWake(eventEl);
  clearTimeout(eventTimer);
  eventTimer = window.setTimeout(() => { eventEl!.hidden = true; }, 4000);
}

function onEvent(c: Json, ev: Json) {
  showEvent(c, ev);
  const text = eventText(ev);
  if (!text) return;
  sysLines.push({ sys: true, id: 'sys-' + Date.now() + '-' + sysLines.length, text, at: Date.now() });
  if (sysLines.length > 100) sysLines.shift();
  renderSoon();
}

let popOpen = false;
let hoverOn = false;
const CHIP_AVS = 3;

function chipLabel(n: number, sync: Json) {
  return tr('Salon : {n} en salle, {text}', { n, text: sync.text.toLowerCase() });
}

function setPop(on: boolean, refocus?: boolean) {
  popOpen = on;
  if (!band) return;
  const pop = band.querySelector<HTMLElement>('.ps-pop');
  const chip = band.querySelector<HTMLElement>('[data-ps-chip]');
  const shown = popOpen || hoverOn;
  if (pop) pop.hidden = !shown;
  if (chip) {
    chip.setAttribute('aria-expanded', shown ? 'true' : 'false');
    if (refocus && !on) chip.focus();
  }
}

function renderBand() {
  if (!band) return;
  const c = partyBridge.client;
  const live = !!c && c.status !== 'idle' && c.status !== 'closed' && !!c.room;
  band.hidden = !live;
  if (eventEl && !live) eventEl.hidden = true;
  if (!live) return;
  const list = c.participants || [];
  const shown = list.slice(0, CHIP_AVS);
  const more = list.length - shown.length;
  const sync = syncText(partyBridge.controller ? partyBridge.controller.drift : null);
  const label = chipLabel(list.length, sync);
  const chatLbl = open ? tr('Masquer la discussion') : tr('Afficher la discussion');
  band.innerHTML = '<button type="button" class="ps-chip" data-ps-chip aria-expanded="false" aria-controls="ps-pop" aria-label="' + esc(label) + '" title="' + esc(label) + '">' + // eslint-disable-line laststream/no-html-sink
    '<span class="ps-avs" aria-hidden="true">' + shown.map((p) => avatarHTML(p).replace('class="wp-av', 'class="wp-av ps-av')).join('') +
    (more > 0 ? '<span class="wp-av ps-av ps-more">+' + more + '</span>' : '') + '</span>' +
    '<span class="ps-dot' + (sync.ok ? '' : ' is-off') + '" data-ps-dot aria-hidden="true"></span></button>' +
    '<div class="ps-pop" id="ps-pop" role="group" aria-label="' + tr('Salon') + '" hidden>' +
    '<div class="ps-n">' + tr('{length} en salle', { length: list.length }) + '</div>' +
    '<div class="ps-sync' + (sync.ok ? '' : ' is-off') + '" data-ps-sync role="status">' + esc(sync.text) + '</div>' +
    '<div class="ps-row"><button type="button" class="ps-btn" disabled aria-label="' + tr('Micro (bientôt disponible)') + '" title="' + tr('Micro : bientôt') + '">' +
    '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3M4 4l16 16"/></svg></button>' +
    '<button type="button" class="ps-btn" data-ps-chat aria-pressed="' + (open ? 'true' : 'false') + '" aria-label="' + chatLbl + '" title="' + chatLbl + '">' +
    '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M15 4v16"/></svg></button></div></div>';
  setPop(popOpen, false);
}

function updateSync() {
  if (!band || band.hidden) return;
  const el = band.querySelector('[data-ps-sync]');
  if (!el) return;
  const sync = syncText(partyBridge.controller ? partyBridge.controller.drift : null);
  if (el.textContent !== sync.text) {
    el.textContent = sync.text;
    const chip = band.querySelector<HTMLElement>('[data-ps-chip]');
    if (chip) {
      const label = chipLabel((partyBridge.client!.participants || []).length, sync);
      chip.setAttribute('aria-label', label);
      chip.title = label;
    }
  }
  if (!sync.ok && !el.classList.contains('is-off')) requestWake(band);
  el.classList.toggle('is-off', !sync.ok);
  const dot = band.querySelector('[data-ps-dot]');
  if (dot) dot.classList.toggle('is-off', !sync.ok);
}

function updateRelayLine() {
  if (!panel || !open) return;
  const relay = panel.querySelector('[data-wp-relay]');
  if (relay) relay.innerHTML = rateHTML(); // eslint-disable-line laststream/no-html-sink
  const box = panel.querySelector('[data-wp-compatbox]');
  const compat = compatHTML();
  if (box && compat !== compatShown) {
    compatShown = compat;
    box.innerHTML = compat; // eslint-disable-line laststream/no-html-sink
  }
}

function flashCopied() {
  inviteCopied = true;
  clearTimeout(copiedTimer);
  copiedTimer = window.setTimeout(() => {
    inviteCopied = false;
    render();
  }, 2000);
}

function attach() {
  const c = partyBridge.client;
  if (c === attached) return;
  attached = c;
  sysLines = [];
  invitedPids.clear();
  lastInviteUrl = '';
  createdHere = false;
  inviteCopied = false;
  chatOpen = true;
  menuOpen = false;
  unread = 0;
  stickBottom = false;
  if (!c) return;
  c.on('welcome', () => {
    replaying = true;
    setTimeout(() => { replaying = false; }, 0);
  });
  c.on('chat', (line) => onChatLine(c, line));
  c.on('wait', () => renderSoon());
  c.on('removed', () => render());
  c.on('linkRenewed', () => { void renewLinkAfterKick(); });
  c.on('react', (r) => floatReaction(c, r));
  c.on('event', (ev) => onEvent(c, ev));
  c.on('settings', () => renderSoon());
  c.on('participants', () => renderSoon());
  c.on('host', (user) => { toast(tr('{user} est maintenant l’hôte', { user })); render(); });
  c.on('muted', () => render());
  c.on('reported', (r) => { if (r.against) toast(tr('Signalement reçu : {against}', { against: r.against })); else toast(tr('Message signalé, merci')); });
  c.on('error', (code) => { const t = partyErrorText(code); if (t) toast(t); });
  c.on('end', (reason) => { toast(endReasonText(reason)); render(); });
}

export function mountPartyPanel(root: HTMLElement, opts: Json) {
  if (rootEl) return;
  rootEl = root;
  getAdapter = opts.adapter;
  panel = document.createElement('aside');
  panel.className = 'lp-party';
  panel.setAttribute('aria-label', tr('Watch party'));
  panel.hidden = true;
  floats = document.createElement('div');
  floats.className = 'lp-party-floats';
  floats.setAttribute('aria-hidden', 'true');
  band = document.createElement('div');
  band.className = 'ps-band';
  band.hidden = true;
  eventEl = document.createElement('div');
  eventEl.className = 'ps-event';
  eventEl.setAttribute('role', 'status');
  eventEl.hidden = true;
  const topRight = root.querySelector('.lp-top-r');
  if (topRight) topRight.prepend(band); else root.appendChild(band);
  root.appendChild(eventEl);
  root.appendChild(floats);
  root.appendChild(panel);
  listenersAc = new AbortController();
  const { signal } = listenersAc;
  offBridge = partyBridge.onChange(() => { attach(); render(); });
  partyBridge.onCreated = () => { togglePartyPanel(true); void inviteAfterCreate(); };
  panel.addEventListener('click', onClick, { signal });
  panel.addEventListener('submit', onSubmit, { signal });
  panel.addEventListener('input', onInput, { signal });
  panel.addEventListener('keydown', onKeyDown, { signal });
  composing = false;
  renderDeferred = false;
  panel.addEventListener('compositionstart', () => { composing = true; }, { signal });
  panel.addEventListener('compositionend', () => { composing = false; if (renderDeferred) renderSoon(); }, { signal });
  band.addEventListener('click', onBandClick, { signal });
  band.addEventListener('pointerenter', (e) => { if (e.pointerType === 'mouse') onBandHover(true); }, { signal });
  band.addEventListener('pointerleave', (e) => { if (e.pointerType === 'mouse') onBandHover(false); }, { signal });
  document.addEventListener('pointerdown', (e) => { if (popOpen && band && !band.contains(e.target instanceof Node ? e.target : null)) setPop(false, false); }, { signal });
  band.addEventListener('keydown', onBandKey, { signal });
  band.addEventListener('focusout', onBandFocusOut, { signal });
  tickTimer = window.setInterval(() => { updateRelayLine(); updateCountdown(); updateSync(); }, 1000);
}

export function unmountPartyPanel() {
  if (!rootEl) return;
  clearInterval(tickTimer);
  tickTimer = 0;
  clearTimeout(copiedTimer);
  copiedTimer = 0;
  clearTimeout(eventTimer);
  eventTimer = 0;
  listenersAc!.abort();
  listenersAc = null;
  offBridge!();
  offBridge = null;
  partyBridge.onCreated = null;
  for (const el of [band, eventEl, floats, panel]) el!.remove();
  rootEl.classList.remove('has-party-panel');
  rootEl = null;
  popOpen = false;
  hoverOn = false;
  panel = null;
  floats = null;
  band = null;
  eventEl = null;
  open = false;
}

export function togglePartyPanel(force?: boolean) {
  open = typeof force === 'boolean' ? force : !open;
  partyBridge.lastError = '';
  attach();
  render();
}

export const isPartyPanelOpen = () => open;

export function setPartyPanelDocked(on: boolean) {
  if (!panel || !rootEl) return;
  panel.classList.toggle('is-docked', on);
  const host = on ? document.body : rootEl;
  if (panel.parentNode !== host) host.appendChild(panel);
}

async function onSubmit(e: Json) {
  const f = e.target;
  if (!(f instanceof HTMLFormElement)) return;
  e.preventDefault();
  e.stopPropagation();
  if (f.matches('[data-wp-send]')) {
    const c = partyBridge.client;
    const text = (f.elements as Json).text.value.slice(0, CHAT_MAX_CHARS);
    const pos = partyBridge.position();
    if (c && (pos === null ? c.sendChat(text) : c.sendChat(text, pos))) { chatDraft = ''; (f.elements as Json).text.value = ''; stickBottom = true; updateChars(); }
    return;
  }
  if (f.matches('[data-wp-create]')) {
    const a = getAdapter();
    const msg = f.querySelector('[data-wp-msg]');
    if (!a || !a.ready) return;
    const vis = (f.querySelector<HTMLInputElement>('input[name="vis"]:checked') || {} as Json).value === 'public' ? 'public' : 'private';
    const pids = isKidProfile() ? [] : [...f.querySelectorAll<HTMLInputElement>('input[name="friend"]:checked')].map((i) => i.value);
    if (creating) return;
    creating = true;
    f.querySelector<HTMLButtonElement>('[type=submit]')!.disabled = true;
    try {
      const room = await partyBridge.create(a, vis);
      creating = false;
      await inviteAfterCreate();
      if (pids.length && room) void inviteChosen(room.id, pids);
    } catch (err) {
      creating = false;
      const cur = () => document.querySelector('[data-wp-create]');
      const btn = cur()?.querySelector<HTMLButtonElement>('[type=submit]');
      if (btn) btn.disabled = false;
      void handlePartyCreateError(err, { retry: () => { const form = cur(); if (form instanceof HTMLFormElement) form.requestSubmit(); }, say: (t) => { const m = cur()?.querySelector('[data-wp-msg]') || msg; if (m) m.textContent = t; } });
    }
  }
}

async function inviteChosen(roomId: string, pids: string[]) {
  let n = 0;
  for (const pid of pids) {
    if (!(await inviteInto(roomId, pid))) break;
    n += 1;
  }
  if (n) toast(n === 1 ? tr('Invitation envoyée') : tr('{n} invitations envoyées', { n }));
  render();
}

async function copyText(url: string, okText: string) {
  if (await copyToClipboard(url)) {
    toast(okText);
    return true;
  }
  toast(tr('Copie impossible : {url}', { url }), { ms: 6000 });
  return false;
}

export function copyLink(id: string) {
  return copyText(roomLink(id), tr('Lien du salon copié'));
}

async function inviteLink(rotate = false) {
  const inv = await partyBridge.createInvite(rotate);
  lastInviteUrl = joinLinkOf(shareBase(), inv.roomId, inv.token);
  return copyText(lastInviteUrl, rotate ? tr('Nouveau lien copié : l’ancien ne fonctionne plus') : tr('Lien d’invitation copié'));
}

async function renewLinkAfterKick() {
  try {
    const inv = await partyBridge.createInvite(false);
    lastInviteUrl = joinLinkOf(shareBase(), inv.roomId, inv.token);
    toast(tr('Lien renouvelé après exclusion'));
  } catch {
    lastInviteUrl = '';
    toast(tr('Lien renouvelé après exclusion : recopie-le avec « Copier le lien d’invitation ».'), { ms: 6000 });
  }
  render();
}

let compatBusy = false;

async function switchCompatible() {
  if (compatBusy) return;
  compatBusy = true;
  toast(tr('Recherche d’une source compatible…'), { ms: 4000 });
  let r: Json = { status: 'none' };
  try {
    r = await partyBridge.switchToCompatible();
  } catch {
    r = { status: 'none' };
  } finally {
    compatBusy = false;
  }
  if (r.status === 'switched') {
    toast(tr('Lecture sur une source compatible avec tous les invités') + (r.audioUnverified ? ' ' + tr('(son non vérifié)') : ''), { ms: 6000 });
  } else {
    toast(tr('Aucune source compatible avec tous les invités'), { ms: 6000 });
  }
  render();
}

async function invite(rotate = false) {
  try {
    if (await inviteLink(rotate)) flashCopied();
  } catch (err) {
    toast(err instanceof UserApiError && err.code === 'not_host' ? tr('Seul l’hôte peut inviter.') : tr('Invitation impossible pour le moment.'));
  }
  render();
}

async function inviteAfterCreate() {
  createdHere = true;
  render();
  if (await partyBridge.waitForHost()) {
    for (let attempt = 1; attempt <= 2; attempt++) {
      try {
        if (await inviteLink()) flashCopied();
        render();
        return;
      } catch {
        if (attempt === 1) await new Promise((resolve) => setTimeout(resolve, 1000));
      }
    }
  }
  toast(tr('Salon créé. Lien d’invitation indisponible : utilise « Copier le lien d’invitation » dans le panneau.'), { ms: 6000 });
  render();
}

function onBandClick(e: Json) {
  const t = e.target instanceof Element ? e.target : null;
  if (!t) return;
  if (t.closest('[data-ps-chat]')) { togglePartyPanel(); return; }
  if (t.closest('[data-ps-chip]')) setPop(!popOpen, false);
}

function onBandHover(on: boolean) {
  hoverOn = on;
  setPop(popOpen, false);
}

function onBandKey(e: Json) {
  if (e.key !== 'Escape' || !(popOpen || hoverOn)) return;
  e.stopPropagation();
  e.preventDefault();
  hoverOn = false;
  setPop(false, true);
}
function onBandFocusOut(e: Json) {
  if (popOpen && band && !band.contains(e.relatedTarget)) setPop(false, false);
}

function onClick(e: Json) {
  const t = e.target instanceof Element ? e.target : null;
  if (!t) return;
  e.stopPropagation();
  const c = partyBridge.client;
  if (t.closest('[data-wp-close]')) { togglePartyPanel(false); return; }
  if (t.closest('[data-wp-menu]')) { setMenu(!menuOpen, true); return; }
  if (t.closest('[data-wp-open-invite]')) { setMenu(true, false, '[data-wp-invite]'); return; }
  if (t.closest('[data-wp-invite]') && c) { void invite(); return; }
  if (t.closest('[data-wp-newlink]') && c) { void invite(true); return; }
  if (t.closest('[data-wp-compat]') && c) { void switchCompatible(); return; }
  if (t.closest('[data-wp-copy]') && c && c.room) { copyLink(c.room.id); return; }
  if (t.closest('[data-wp-chat-toggle]')) { toggleChat(); return; }
  if (t.closest('[data-wp-leave]')) { partyBridge.leave(); togglePartyPanel(false); toast(tr('Tu as quitté le salon')); return; }
  if (t.closest('[data-wp-end]')) {
    if (window.confirm(tr('Terminer le salon pour tous les participants ?'))) partyBridge.end();
    return;
  }
  const react = t.closest('[data-wp-react]');
  if (react && c) {
    if (!partyReactLimit.ready()) return;
    const pos = partyBridge.position();
    const sent = pos === null ? c.sendReact(react.dataset.wpReact) : c.sendReact(react.dataset.wpReact, pos);
    if (sent) partyReactLimit.sent();
    return;
  }
  const set = t.closest('[data-wp-set]');
  if (set && c) { c.sendSettings({ [set.dataset.wpSet]: set.dataset.value }); return; }
  const friend = t.closest('[data-wp-friend]');
  if (friend && c && c.room) {
    friend.disabled = true;
    void inviteInto(c.room.id, friend.dataset.wpFriend).then((ok) => { if (ok) toast(tr('Invitation envoyée')); render(); });
    return;
  }
  const mute = t.closest('[data-wp-mute]');
  if (mute && c) { c.mute(mute.dataset.wpMute, mute.dataset.muted !== '1'); return; }
  const host = t.closest('[data-wp-host]');
  if (host && c) { if (window.confirm(tr('Céder le rôle d’hôte à {wpHost} ?', { wpHost: host.dataset.wpHost }))) c.transfer(host.dataset.wpHost); return; }
  const kick = t.closest('[data-wp-kick]');
  if (kick && c) { if (window.confirm(tr('Exclure {wpKick} du salon ?', { wpKick: kick.dataset.wpKick }))) c.kick(kick.dataset.wpKick); return; }
  const rep = t.closest('[data-wp-report]');
  if (rep && c) { c.report(rep.dataset.wpReport, 'chat'); }
}
