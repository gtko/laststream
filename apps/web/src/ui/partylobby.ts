/* Salon d'attente d'une watch party (Social v3, lot F6) : plein écran avant le départ. Bandeau du titre, participants (avatar,
 * état prêt, qualité, recherche de source), tuile « Inviter », réglages de l'hôte, vote du titre, discussion, puis départ avec
 * compte à rebours ; à zéro, chacun lance la lecture avec SA source (voir partyBridge.launchRoom).
 * Possède aussi les points d'entrée partagés `inviteToParty` et `openPartyLobby` (socialHooks.js).
 * Tout texte venu d'un participant passe par esc() ; l'interface est entièrement accessible au clavier. */
import { auth, isKidProfile, isServerMode, onAuthChange } from '../data/auth';
import type { Json } from '../data/lt';
import { onPartyInvite, subscribe as socialSubscribe } from '../data/socialStore';
import { UserApiError } from '../data/userApi';
import { userStore } from '../data/userStore';
import { partyBridge } from '../party/bridge';
import { endReasonText, joinLinkOf } from '../party/join';
import {
  buildSourceRows, CONTROL_OPTIONS, countdownLeft, eventText, hostSourceLine, launchText, neighborKey, noSourceInRoomLanguage, REACTION_OPTIONS, readySummary, readyText,
  recentBubbles, settingsSummary, SOURCE_BADGE_TEXT, sourceLanguageWarning, sourceSearchText, startWithoutText, WAIT_LATE_OPTIONS, type SourceRow,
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
import { actBtn, chatItem, ICON, linkBoxHTML, paneHead, participantCard, seg, shellHTML, sourceProviderHTML, voteHTML } from './partyLobbyView';
import { closePicker, openVotePicker, pickerOpen } from './partyLobbyPicker';
import { copyToClipboard, esc } from './util';
import { t as tr } from '../i18n';

const MAX_PARTICIPANTS_FALLBACK = 20;
const SEARCH_POLL_MAX = 8;
const SEARCH_POLL_MS = 2000;
/** Écart toléré entre l'échéance du compte à rebours et l'instant où `countdown: null` arrive (horloges, réseau). */
const COUNTDOWN_TOLERANCE_MS = 1000;
/** Délai avant d'envoyer au salon un choix de source (flèches enchaînées : seul le dernier part). */
const DECLARE_DELAY_MS = 300;


/** Vue du salon d'attente (null : fermé). */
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
/** Compte à rebours vu dans ce salon : échéance (heure du serveur) tant qu'il court, et drapeau pour retenir la lecture au départ. */
let countdownDue: number | null = null;
let countdownSeen = false;
let declareTimer = 0;
let myVote = '';
let lastVoteOptions: Json[] = [];
let feed: Json[] = [];
let prep = { phase: 'idle', quality: '' };
let prepRun = 0;
/** Sources du participant : liste reçue (progressive), choix explicite (clé stable), source retenue, libellé déjà annoncé au salon et ordre des lignes déjà affichées (elles ne bougent plus). */
const freshSources = (): Json => ({ views: [], loaded: null, searching: false, explicit: '', selected: null, declared: '', order: [] });
let src = freshSources();
let socialOff: (() => void) | null = null;
let opener: Json = null;
/** Panneau ouvert à droite : '' (aucun), 'chat', 'friends', 'sources' ou 'settings'. Un seul à la fois, Retour le ferme. */
let sheet = '';
let releaseSheet: (() => void) | null = null;
/** Messages des autres arrivés pendant que la discussion est fermée (pastille du bouton Discussion). */
let unread = 0;
let bubbleTimer = 0;
/** Lien d'invitation sans compte affiché en QR code dans « Inviter » (hôte). */
let qrLink = '';
/** Retire le salon d'attente de la pile du bouton retour (voir backStack.js). */
let releaseBack: (() => void) | null = null;
/** Ouverture en cours : une seconde ouverture pendant l'attente du serveur rend la première sans effet. */
let openSeq = 0;
/** Lien d'invitation que la copie automatique n'a pas pu poser dans le presse-papiers : affiché dans un champ à copier à la main. */
let manualLink = '';

const isHost = () => !!(client && client.isHost);
const myName = () => (client && client.you ? client.you.username : '');
const sNow = () => (client ? client.serverNow() : Date.now());

// ---------- Rendu ----------
/** Rangée des actions : départ (hôte) ou attente (invité), puis Réglages, Discussion, Changer de titre / Inviter, Quitter. */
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

/** Panneau des réglages (hôte) : chaque réglage en gros boutons, ◀ ▶ pour changer. */
function settingsPaneHTML() {
  if (!isHost()) return '';
  const s = client.settings;
  return paneHead('settings', tr('Réglages du salon'), tr('Changés pour tout le monde')) +
    '<div class="pl-sets">' + seg('control', tr('Qui contrôle la lecture'), CONTROL_OPTIONS, s.control) +
    seg('waitLate', tr('Attendre les retardataires'), WAIT_LATE_OPTIONS, s.waitLate) +
    seg('reactions', tr('Réactions à l’écran'), REACTION_OPTIONS, s.reactions) + '</div>';
}

/** Panneau de droite rendu avec l'écran : sources ou réglages. */
function paneHTML(id: string, inner: string) {
  if (!inner) return '';
  return '<div class="pl-sheet" role="dialog" aria-modal="true" aria-labelledby="pl-pane-' + id + '" data-pl-pane="' + id + '"' + (sheet === id ? '' : ' hidden') + '>' + inner + '</div>';
}

function mainHTML() {
  const room = client.room;
  const list = client.participants;
  const sum = readySummary(list.map((p: Json) => (p.guest ? { ...p, ready: true, status: 'ready' } : p)));
  const max = room && room.maxParticipants ? room.maxParticipants : MAX_PARTICIPANTS_FALLBACK;
  const poster = room && room.poster ? cssUrl(safeTmdbImage(room.poster, 'w780')) : '';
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
    '<section class="pl-body">' + status +
    '<div class="pl-row"><div class="pl-lb pl-grow">' + tr('Participants · {length} / {max}', { length: list.length, max }) + '</div><span class="pl-ready" aria-live="polite">' + esc(readyText(sum)) + '</span></div>' +
    '<ul class="pl-grid" aria-label="' + tr('Participants') + '">' + cards + invite + '</ul>' + prepNoteHTML() + sourceSummaryHTML() +
    '<div class="pl-acts">' + actionsHTML(sum) + '</div></section>' +
    paneHTML('sources', sourcesHTML()) + paneHTML('settings', settingsPaneHTML()) + countdownHTML();
}

const roomLang = () => (client && client.room ? roomLangOf(client.room.language, '') : null);
/** Libellé de la version lue par l'hôte (son « prêt » porte la source) ; null pour l'hôte lui-même. */
const hostLabelOf = () => {
  if (!client || isHost()) return null;
  const h = client.participants.find((p: Json) => p.host);
  return h && h.quality ? h.quality : null;
};

/** Identifiants opaques des lignes de sources : la clé d'une source peut contenir un lien (jeton de débrideur), le DOM ne reçoit que « s1 », « s2 »… */
const rowIds = new Map();
const rowKeys = new Map();
function rowIdOf(key: string) {
  let id = rowIds.get(key);
  if (!id) { id = 's' + (rowIds.size + 1); rowIds.set(key, id); rowKeys.set(id, key); }
  return id;
}

/** Fournisseur d'une ligne (« Lumpi ») et doublons regroupés (« +2 fournisseurs », essayés en premier si la source échoue). */
/** « Ma source » : les sources trouvées (langue, qualité), celle qui sera lancée au départ, et ce qui la rapproche de l'hôte. */
function sourceRows(): SourceRow[] {
  const ctx = webCompatContext();
  return buildSourceRows(src.views, {
    selectedKey: src.selected ? sourceKeyOf(src.selected) : '', hostLabel: hostLabelOf(), roomLanguage: roomLang(), order: src.order,
    compat: (v) => { const w = webCompatOf(v, ctx); return w.level === 'ok' ? null : w.reason; },
  });
}

/** « Ta source » : une seule ligne, la source retenue ; ◀ ▶ passe à la voisine, OK ouvre la liste complète. */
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
  const focusable = rows.some((r) => r.selected) ? '' : rows[0] && rowIdOf(rows[0].key);
  const list = rows.map((r) => '<button type="button" role="radio" class="pl-src-row' + (r.selected ? ' on' : '') + '" aria-checked="' + (r.selected ? 'true' : 'false') + '"' +
    ' data-pl-source data-key="' + rowIdOf(r.key) + '" tabindex="' + (r.selected || rowIdOf(r.key) === focusable ? '0' : '-1') + '">' +
    '<span class="pl-src-dot" aria-hidden="true"></span><span class="pl-src-main"><b>' + esc(r.label) + '</b>' + (r.meta ? '<span class="pl-src-meta">' + esc(r.meta) + '</span>' : '') + sourceProviderHTML(r) +
    (r.detail ? '<span class="pl-src-detail">' + esc(r.detail) + '</span>' : '') +
    (r.release ? '<span class="pl-src-file" title="' + esc(r.release) + '">' + esc(r.release) + '</span>' : '') +
    (r.warn ? '<span class="pl-src-compat">' + esc(r.warn) + '</span>' : '') + '</span>' +
    (r.badge ? '<span class="pl-src-badge is-' + r.badge + '">' + esc(SOURCE_BADGE_TEXT[r.badge]) + '</span>' : '') + '</button>').join('');
  return paneHead('sources', tr('Choisir ma source'), tr('Les autres gardent la leur')) +
    '<section class="pl-src" aria-labelledby="pl-src-t"><div class="pl-row"><div class="pl-lb pl-grow" id="pl-src-t">' + tr('Ma source') + '</div>' +
    '<span class="pl-src-status" role="status">' + esc(sourceSearchText(found, src.searching)) + '</span></div>' +
    (hostLine ? '<p class="pl-src-host">' + esc(hostLine) + '</p>' : '') + banner +
    '<div class="pl-src-list" role="radiogroup" aria-labelledby="pl-src-t">' + list + '</div>' +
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

// ---------- Discussion ----------
function feedHTML() {
  const items = feed.map((it) => (it.kind === 'sys' ? '<div class="pl-sys">' + esc(it.text) + '</div>' : chatItem(it.line, client.participants.find((p: Json) => p.username === it.line.from) || { username: it.line.from }, it.line.from === myName()))).join('');
  return (items || '<p class="pl-empty">' + tr('Aucun message pour l’instant.') + '</p>') + voteHTML(client.vote, { mine: myVote, host: isHost(), hostName: client.room ? client.room.host : tr('L’hôte') });
}

function sideBodyHTML() {
  return tab === 'friends' ? friendsListHTML('pl-friend') + inviteExtrasHTML() : feedHTML();
}

/** « Inviter » de l'hôte : lien à copier et QR code pour rejoindre sans compte depuis un téléphone (utile sur une TV). */
function inviteExtrasHTML() {
  if (!isHost()) return '';
  return linkBoxHTML(client.participants.filter((p: Json) => p.guest).length, { copied: linkCopied, manual: manualLink }) + '<div class="pl-qr" data-pl-qr-slot>' + (qrLink ? '' : '<button type="button" class="pl-act" data-pl-qr><span class="pl-act-t">' + tr('QR code pour rejoindre') + '</span>' +
    '<span class="pl-act-s">' + tr('Sans compte, depuis un téléphone') + '</span></button>') + '</div>';
}

/** Bulles des derniers messages au-dessus des avatars (pas quand la discussion est ouverte) ; repeint quand la plus ancienne s'efface. */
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
  body.innerHTML = sideBodyHTML(); // eslint-disable-line laststream/no-html-sink -- gabarit échappé par esc()
  // Seulement si le fil était déjà en bas : remonter dans la discussion ne doit pas être annulé à chaque rafraîchissement.
  if (stick) body.scrollTop = body.scrollHeight;
  const side = root.querySelector<HTMLElement>('[data-pl-side]');
  if (side) side.hidden = sheet !== 'chat' && sheet !== 'friends';
  const title = root.querySelector<HTMLElement>('#pl-side-t');
  if (title) title.textContent = tab === 'friends' ? tr('Inviter des amis') : tr('Discussion');
  const slot = root.querySelector<HTMLElement>('[data-pl-qr-slot]');
  if (slot && qrLink && !slot.firstChild) slot.appendChild(qrSvg(qrLink, tr('QR code du lien d’invitation')));
  const chatOnly = root.querySelectorAll<HTMLElement>('[data-pl-chatonly]');
  chatOnly.forEach((el: HTMLElement) => { el.hidden = tab !== 'chat'; });
}

function paintMain() {
  if (!root || !client) return;
  const main = root.querySelector<HTMLElement>('[data-pl-main]');
  if (!main) return;
  const keep = main.contains(document.activeElement) ? focusKey(document.activeElement as HTMLElement) : '';
  const scroll = main.scrollTop;
  main.innerHTML = mainHTML(); // eslint-disable-line laststream/no-html-sink -- gabarit échappé par esc()
  main.scrollTop = scroll;
  if (keep) restoreFocus(main, keep);
}

/** Repère stable d'un contrôle du salon, pour lui rendre le focus après un nouveau rendu. */
function focusKey(el: HTMLElement) {
  for (const a of ['plSource', 'plSet', 'plStart', 'plStartNow', 'plCopy', 'plInviteTile', 'plChange', 'plLeave', 'plRetry', 'plSrcSum', 'plOpen', 'plClose']) {
    if (el.dataset && a in el.dataset) return '[data-' + a.replace(/[A-Z]/g, (c) => '-' + c.toLowerCase()) + ']' + (a === 'plSet' ? '[data-value="' + el.dataset.value + '"]' : a === 'plSource' ? '[data-key="' + String(el.dataset.key).replace(/["\\]/g, '\\$&') + '"]' : a === 'plOpen' ? '[data-pl-open="' + el.dataset.plOpen + '"]' : '');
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

// ---------- Fil de discussion ----------
const pushSys = (text: string) => { feed.push({ kind: 'sys', text, at: Date.now() }); feed = feed.slice(-200); };

function seedFeed() {
  feed = client.chat.map((line: Json) => ({ kind: 'chat', line, at: line.at }));
}

// ---------- Préparation (recherche de source) ----------
/**
 * Source retenue : le choix explicite du participant, sinon la version de l'hôte, sinon la meilleure dans la langue du salon (sans
 * source dans cette langue, la meilleure : l'avertissement le dit). Se déclare prêt avec ce libellé dès qu'une source existe.
 */
function applyChoice(opts: { defer?: boolean } = {}) {
  const c = client;
  if (!c || !c.room) return;
  const choice = currentChoice();
  const view = choice.view || bestSource(eligibleViews(src.views));
  src.selected = view;
  if (!view) return;
  const label = sourceLabel(view).slice(0, 40);
  prep = { phase: 'ready', quality: label };
  // Un choix explicite de même libellé que la présélection est tout de même annoncé (l'hôte aligne les autres sur sa source).
  if (opts.defer) { declareSoon(); return; }
  if (src.declared === label) return;
  src.declared = label;
  c.sendReady(true, label);
  c.sendStatus('ready');
}

/** Sources choisies d'office : celles que le navigateur lit (comme player/session.ts), sans les mémorisées en échec ; toute la liste si rien ne reste. */
function eligibleViews(views: Json[]) {
  const req = roomRequest();
  const bad = req ? badSources(req.key + ':' + (req.season ?? '') + ':' + (req.episode ?? '')) : new Map();
  const good = views.filter((v: Json) => !bad.has(badSourceKey(v)));
  const usable = good.length ? good : views;
  const ctx = webCompatContext();
  const compatible = ctx.web ? usable.filter((v: Json) => webCompatOf(v, ctx).level === 'ok') : usable;
  return compatible.length ? compatible : views;
}

/** Choix courant : l'explicite du participant (même hors sources compatibles), sinon la présélection parmi les sources compatibles. */
function currentChoice() {
  const c = client;
  const explicit = src.explicit ? src.views.find((v: Json) => sourceKeyOf(v) === src.explicit) : null;
  return chooseSource(explicit ? src.views : eligibleViews(src.views), { explicit, fingerprint: c.room.fingerprint, hostLabel: hostLabelOf(), roomLanguage: roomLang() });
}

/** Annonce au salon le dernier choix, 300 ms après la dernière sélection (une flèche enchaînée ne sature pas la limite de débit). */
function declareSoon() {
  clearTimeout(declareTimer);
  declareTimer = window.setTimeout(() => {
    declareTimer = 0;
    if (!client) return;
    applyChoice();
    if (isHost() && src.selected) partyBridge.announceSource(src.selected);
  }, DECLARE_DELAY_MS);
}

/** Choix explicite d'une source : il prime sur la présélection ; l'hôte l'annonce tout de suite pour que les autres s'alignent. */
function chooseSourceKey(id: string) {
  const key = rowKeys.get(id);
  const view = key ? src.views.find((v: Json) => sourceKeyOf(v) === key) : null;
  if (!view || !client) return;
  src.explicit = key;
  applyChoice({ defer: true });
  renderSoon();
}

/** Cherche les sources du titre et rend la liste au fur et à mesure ; se déclare prêt dès qu'une source est retenue. */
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
  } catch { /* recherche interrompue : la liste déjà reçue reste */ }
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

// ---------- Départ ----------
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

/**
 * Fin du compte à rebours (ou salon déjà en lecture) : le salon d'attente se ferme et chacun lance sa lecture. `hold` : vrai après un
 * compte à rebours vu dans ce salon (la lecture attend les sources), faux à l'arrivée en cours de film.
 */
function launch(hold: boolean) {
  if (launched || !client) return;
  launched = true;
  clearTimeout(declareTimer);
  declareTimer = 0;
  // La source retenue est lancée telle quelle, sans seconde recherche ; sans liste, le départ cherche comme avant.
  let choice = src.selected && src.loaded ? { view: src.selected, loaded: src.loaded } : null;
  // Sans choix explicite et sans source dans la langue du salon alors que la recherche continue : la recherche reprend, avec son attente.
  if (choice && !src.explicit && (src.searching || src.loaded.pending.length) && currentChoice().motif === 'languageFallback') choice = null;
  closeLobby(true);
  togglePartyPanel(true);
  partyBridge.launchRoom(choice, { hold: !!hold }).catch((err) => {
    toast(err && err.code === 'media_unsupported' ? tr('Ce salon ne peut pas être lu depuis cette application.') : tr('Lancement de la lecture impossible.'));
  });
}

// ---------- Liaison avec le salon ----------
function bind(c: Json) {
  const on = (event: string, fn: (...args: Json[]) => void) => { offs.push(c.on(event, fn)); };
  on('welcome', () => {
    seedFeed();
    if (c.state && c.state.playing) { launch(false); return; }
    // Reconnexion : un choix existant est conservé et redéclaré, la recherche ne repart pas.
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
      // Le serveur envoie `countdown: null` à l'expiration, puis `state` en lecture : l'un ou l'autre peut manquer (alarme devancée par
      // le pas de 250 ms, participant qui arrive avant l'alarme). Échéance atteinte : le départ a lieu ; annulé avant : rien ne part.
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
    // Vote clos : le salon change de titre. Le titre vient des options du vote ; la recherche de source repart.
    const won = lastVoteOptions.find((o) => o.tmdbId === media.tmdbId && (o.type === media.type));
    if (c.room && won) c.room = { ...c.room, title: won.title, poster: null };
    pushSys(tr('Le titre est maintenant « {v} »', { v: (won ? won.title : c.room ? c.room.title : '…') }));
    src = freshSources(); // nouveau titre ou épisode : le choix de source ne vaut plus
    void prepare();
    renderSoon();
  });
  on('host', () => renderSoon());
  on('status', () => {
    // Connexion fermée ailleurs (lecteur fermé, autre salon rejoint) : le salon d'attente ne reste pas ouvert sur un salon quitté.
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

// ---------- Ouverture et fermeture ----------
/** Ouvre un panneau de droite (discussion, invitations, sources, réglages) ; Retour ou Échap le ferme et rend le focus au bouton. */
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
}

/** Ferme le panneau ouvert ; `refocus` : le focus revient au bouton qui l'a ouvert. */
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

/** ◀ ▶ sur « Ta source » : passe à la source voisine sans ouvrir la liste. */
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
  // Visible aussi par-dessus le lecteur ouvert en grand (invitation acceptée pendant une lecture).
  root.setAttribute('data-over-player', '');
  root.innerHTML = shellHTML(); // eslint-disable-line laststream/no-html-sink -- gabarit échappé par esc()
  document.body.appendChild(root);
  releaseBack = pushLayer(onBack);
  document.body.classList.add('has-party-lobby');
  root.addEventListener('click', onClick);
  root.addEventListener('submit', onSubmit);
  root.addEventListener('keydown', onKey);
  socialOff = socialSubscribe(() => { if (tab === 'friends') paintSide(); });
}

/** Bouton retour (Android, navigateur) : quitte le salon d'attente, comme « Quitter », au lieu de changer la page du dessous. */
function onBack() {
  releaseBack = null;
  if (!root) return;
  if (isHost() && !window.confirm(tr('Fermer le salon d’attente pour tout le monde ?'))) { releaseBack = pushLayer(onBack); return; }
  const host = isHost();
  closeLobby(false);
  toast(host ? tr('Salon fermé') : tr('Tu as quitté le salon'));
}

function closeLobby(keepClient: boolean) {
  if (releaseSheet) { releaseSheet(); releaseSheet = null; }
  sheet = '';
  unread = 0;
  qrLink = '';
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

/** Une lecture d'un autre titre restée ouverte sous le salon d'attente est mise en pause (son son couvrirait le salon). */
function pauseOtherPlayback() {
  const a = partyBridge.adapter ? partyBridge.adapter() : null;
  try { if (a && a.ready && a.engine && !a.engine.state().paused) a.engine.pause(); } catch { /* moteur pas prêt */ }
}

/** Ouvre le salon d'attente d'une watch party (connexion au salon si besoin). Rien pour un profil enfant ou hors compte. */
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
  // Une autre ouverture a pris la suite pendant l'attente (double activation) : elle seule monte le salon d'attente.
  if (seq !== openSeq) return;
  client = partyBridge.client;
  if (!client) { partyBridge.lobby = false; return; }
  mount();
  // Lecture d'un autre titre restée ouverte dessous (elle n'appartient plus à aucun salon) : en pause.
  if (other) pauseOtherPlayback();
  bind(client);
  // Une connexion déjà ouverte a reçu sa bienvenue : le salon d'attente démarre sans la réécouter.
  if (client.you) {
    seedFeed();
    if (client.state && client.state.playing && client.countdownAt === null) { launch(false); return; }
    void prepare();
    syncCountdownTimer();
  }
  render();
  // Le focus va droit au bouton principal (Lancer chez l'hôte, Discussion chez les invités) : un appui suffit à la télécommande.
  const first = root!.querySelector<HTMLElement>('[data-pl-start]:not(:disabled), [data-pl-start-now], [data-pl-open="chat"]') || root!.querySelector<HTMLElement>('#pl-title');
  if (first) first.focus({ preventScroll: true });
}

// ---------- Création depuis une fiche ----------
/**
 * Crée le salon d'attente d'un titre (hôte) puis l'ouvre. `req` : cible de lecture (type, id, name, season, episode) ;
 * `invite` : amis (pid) à inviter tout de suite. Un échec donne un message humain ; profil verrouillé : saisie du PIN puis nouvel essai.
 */
export async function createLobbyFor(req: Json, poster: string | null, visibility: Parameters<typeof partyBridge.createLobby>[2], from: Json, invite: string[] = []) {
  try {
    const room = await partyBridge.createLobby(req, poster || null, visibility);
    await openLobby(room.id, from);
    if (invite.length && (await partyBridge.waitForHost())) await inviteMany(room.id, invite);
  } catch (err) {
    void handlePartyCreateError(err, { retry: () => { void createLobbyFor(req, poster, visibility, from, invite); } });
  }
}

/** Invite plusieurs amis dans un salon dont on est membre ; un seul message récapitulatif. */
export async function inviteMany(roomId: string, pids: string[]) {
  if (!pids || !pids.length) return;
  const done = await Promise.all(pids.map((pid: string) => inviteInto(roomId, pid)));
  const n = done.filter(Boolean).length;
  if (n) toast(n === 1 ? tr('Invitation envoyée') : tr('{n} invitations envoyées', { n }));
}

// ---------- Invitation d'un ami ----------
/** Création de salon lancée par `inviteToParty`, tant qu'elle n'a pas abouti. */
let creating: Promise<Json> | null = null;
/** Point d'entrée partagé : invite `pid` dans ma watch party active, ou en crée une sur le titre en cours de lecture. */
export async function inviteToParty(pid: string) {
  if (isKidProfile() || !isServerMode()) return;
  // Une création de salon est en cours (plusieurs amis choisis, double clic) : on l'attend au lieu d'en créer un second.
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

// ---------- Vote du titre ----------
/** Sélecteur de titre de l'hôte (partyLobbyPicker.ts) : le vote lancé, la discussion s'ouvre pour le suivre. */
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

// ---------- Événements ----------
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
      // Le lien reste affiché dans un champ sélectionnable : un toast ne se copie pas.
      manualLink = url;
      toast(tr('Copie automatique impossible : le lien est affiché, copie-le à la main.'), { ms: 6000 });
    }
  } catch {
    toast(tr('Invitation impossible pour le moment.'));
  }
  linkBusy = false;
  renderSoon();
}

/** QR code du lien d'invitation sans compte (hôte), à scanner depuis un téléphone : la copie du lien ne sert à rien sur une TV. */
async function showQr() {
  if (linkBusy || !isHost()) return;
  linkBusy = true;
  try {
    const inv = await partyBridge.createInvite(false);
    qrLink = joinLinkOf(shareBase(), inv.roomId, inv.token);
  } catch {
    toast(tr('Invitation impossible pour le moment.'));
  }
  linkBusy = false;
  paintSide();
}

function onClick(e: MouseEvent) {
  const t = e.target instanceof Element ? e.target : null;
  if (!t || !client) return;
  if (t.closest<HTMLElement>('[data-pl-leave]')) {
    if (isHost() ? window.confirm(tr('Fermer le salon d’attente pour tout le monde ?')) : true) {
      const host = isHost();
      closeLobby(false);
      if (host) toast(tr('Salon fermé')); else toast(tr('Tu as quitté le salon'));
    }
    return;
  }
  const open = t.closest<HTMLElement>('[data-pl-open]');
  if (open) { openSheet(open.dataset.plOpen as string); return; }
  if (t.closest<HTMLElement>('[data-pl-invite-tile]')) { openSheet('friends'); return; }
  if (t.closest<HTMLElement>('[data-pl-src-sum]')) { openSheet('sources'); return; }
  if (t.closest<HTMLElement>('[data-pl-close]')) { closeSheet(true); return; }
  if (t.closest<HTMLElement>('[data-pl-qr]')) { void showQr(); return; }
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

/** Flèches dans un groupe de boutons radio (réglages) ou d'onglets ; Échap ferme le sélecteur de titre. */
function onKey(e: KeyboardEvent) {
  // Les raccourcis de la page et du lecteur restés dessous (retour, navigation aux flèches, lecture) ne s'appliquent pas ici.
  e.stopPropagation();
  if (e.key === 'Escape' && pickerOpen()) { closePicker(); return; }
  if (e.key === 'Escape' && sheet) { e.preventDefault(); closeSheet(true); return; }
  const vertical = e.key === 'ArrowUp' || e.key === 'ArrowDown';
  if (!vertical && e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
  const t = e.target instanceof Element ? e.target : null;
  if (t && !vertical && t.closest('[data-pl-src-sum]')) { e.preventDefault(); if (!e.repeat) stepSource(e.key === 'ArrowRight' ? 1 : -1); return; }
  const group = t && t.closest<HTMLElement>('[role="radiogroup"], [role="tablist"]');
  if (!group || !t || (vertical && group.getAttribute('role') !== 'radiogroup')) { remoteArrow(e); return; }
  // Touche maintenue : une seule sélection (chaque flèche clique la ligne et peut envoyer des messages au salon).
  if (e.repeat) { e.preventDefault(); return; }
  const items = [...group.querySelectorAll<HTMLElement>('[role="radio"]:not(:disabled), [role="tab"]')];
  const i = items.indexOf(t as HTMLElement);
  if (i < 0) return;
  e.preventDefault();
  const next = items[(i + (e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length];
  next.focus();
  next.click();
}

/** Télécommande : les flèches que le salon ne prend pas déplacent le focus dans le salon (la navigation de la page est coupée dessous). */
function remoteArrow(e: KeyboardEvent) {
  if (document.documentElement.dataset.device !== 'tv' || e.ctrlKey || e.altKey || e.metaKey) return;
  const t = e.target;
  if (t instanceof HTMLInputElement && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) return;
  e.preventDefault();
  const dir = ({ ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right' } as const)[e.key as 'ArrowUp'];
  void import('../remote/spatial').then((m) => { m.spatialMove(dir); });
}

// ---------- Invitations reçues ----------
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

// Changement de profil (adulte vers adulte compris) : le salon d'attente du profil quitté est fermé et sa connexion coupée.
let lobbyPid = auth.profile ? auth.profile.id : '';
onAuthChange(() => {
  const pid = auth.profile ? auth.profile.id : '';
  if (pid === lobbyPid) return;
  lobbyPid = pid;
  if (root || partyBridge.client) closeLobby(false);
});

/** Pour les tests : état interne du salon d'attente. */
export const isLobbyOpen = () => root !== null;
