import '../styles/partyjoin.css';
import { requireBase } from '../data/config';
import { enterPartyAsGuest } from '../data/socialApi';
import { UserApiError } from '../data/userApi';
import { socketUrl } from '../party/bridge';
import { GUEST_AVATARS, guestAvatarToSend, initialGuestAvatar, saveGuestAvatar } from '../party/guestAvatar';
import { type BufferReporter, createBufferReporter, isUnderrun } from '../party/guestbuffer';
import type { PartyWait, SocketLike } from '../party/client';
import { cleanPseudo, clearGuestSession, entryErrorText, guestWsPath, hashWithoutToken, loadGuestSession, saveGuestSession, waitingHostText } from '../party/join';
import { GuestRelaySession, type GuestRelayView } from '../relay/session';
import type { GuestPlayer } from '../relay/player/player';
import type { PlayerCallbacks } from '../relay/player/types';
import { avatarAttrs } from './avatar-art';
import { detailEl } from './dom';
import { createGuestChat } from './guestchat';
import { createGuestControls } from './guestplayer';
import { createGuestSubs } from './guestsubs';
import { esc } from './util';
import { t as tr } from '../i18n';

const TERMINAL = new Set(['refused', 'ended', 'left']);
const STAGE = new Set(['joining', 'waiting-host', 'connecting-host', 'loading', 'ready', 'host-lost']);
const WARN = new Set(['unsupported', 'host-lost', 'refused', 'ended']);
const WAIT_TEXT: Record<string, string> = {
  joining: tr('Connexion au salon…'),
  'waiting-host': tr('En attente de l’hôte…'),
  'connecting-host': tr('Connexion à l’hôte…'),
  loading: tr('Ouverture de la lecture…'),
  'host-lost': tr('Liaison avec l’hôte interrompue'),
};
const READY_TEXT = tr('Lecture partagée prête : pause, reprise et sauts valent pour tout le salon.');
const TOAST_MS = 4000;

let session: GuestRelaySession | null = null;
let timer: ReturnType<typeof setInterval> | null = null;
let statusTimer: ReturnType<typeof setTimeout> | undefined;
let audioCtx: AudioContext | null = null;
let joining = false;
let currentRoom = '';
let lastView: GuestRelayView | null = null;
let controls: ReturnType<typeof createGuestControls> | null = null;
let subs: ReturnType<typeof createGuestSubs> | null = null;
let chat: ReturnType<typeof createGuestChat> | null = null;
let subsOff: (() => void) | null = null;
let roomWait: PartyWait | null = null;
let bufferReporter: BufferReporter | null = null;
let livePlayer: GuestPlayer | null = null;

function unlockAudio() {
  try {
    const Ctx = window.AudioContext || (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) return;
    audioCtx = new Ctx();
    void audioCtx.resume().catch(() => undefined);
  } catch {
    audioCtx = null;
  }
}

function closeAudio() {
  if (audioCtx) void audioCtx.close().catch(() => undefined);
  audioCtx = null;
}

function stopSession() {
  if (timer !== null) clearInterval(timer);
  timer = null;
  clearTimeout(statusTimer);
  statusTimer = undefined;
  subsOff?.();
  subsOff = null;
  subs?.setTracks([]);
  chat?.unbind();
  if (session) session.destroy();
  session = null;
  lastView = null;
  roomWait = null;
  bufferReporter = null;
  livePlayer = null;
  closeAudio();
}

function destroyControls() {
  subs?.destroy();
  subs = null;
  chat?.destroy();
  chat = null;
  controls?.destroy();
  controls = null;
}

export function teardownPartyJoin() {
  stopSession();
  destroyControls();
}

function dropTokenFromUrl() {
  try {
    const hash = location.hash || '';
    if (/\?t=/.test(hash)) history.replaceState(null, '', location.pathname + location.search + hashWithoutToken(hash));
  } catch {
  }
}

function exposeStats(s: GuestRelaySession) {
  let on = false;
  try {
    on = globalThis.localStorage?.getItem('ls.debug') === '1';
  } catch {
    on = false;
  }
  if (on) (window as Window & { __lsRelayStats?: unknown }).__lsRelayStats = Object.freeze(s.debugCounts());
}

function setWho(root: Element, name: string) {
  const who = root.querySelector<HTMLElement>('[data-pj-who]');
  if (!who) return;
  who.textContent = name ? tr('Pseudo : {name}', { name }) : '';
  who.hidden = !name;
}

function paintStatus(root: Element, text: string, warn: boolean) {
  const status = root.querySelector('[data-pj-status]') as HTMLElement;
  status.dataset.tone = warn ? 'warn' : '';
  if (status.textContent === text) return;
  status.textContent = text;
  clearTimeout(statusTimer);
  statusTimer = undefined;
  delete status.dataset.fade;
  if (text && !warn && root.classList.contains('is-joined')) {
    statusTimer = setTimeout(() => {
      statusTimer = undefined;
      status.dataset.fade = 'out';
    }, TOAST_MS);
  }
}

function refresh(root: Element) {
  if (!session || !controls) return;
  const v = session.tick();
  lastView = v;
  exposeStats(session);
  if (v.phase !== 'joining' && !TERMINAL.has(v.phase)) dropTokenFromUrl();
  const text = [v.message || (v.phase === 'ready' ? READY_TEXT : ''), v.note].filter(Boolean).join(' ');
  root.classList.toggle('is-joined', !TERMINAL.has(v.phase));
  paintStatus(root, text, WARN.has(v.phase) || (v.phase === 'waiting-host' && v.message !== waitingHostText()));
  const form = root.querySelector('[data-pj-form]') as HTMLElement;
  const submit = root.querySelector('[data-pj-join]') as HTMLElement;
  const leave = root.querySelector('[data-pj-leave]') as HTMLElement;
  const player = root.querySelector('[data-pj-player]') as HTMLElement;
  if (TERMINAL.has(v.phase)) {
    if (currentRoom) clearGuestSession(currentRoom);
    stopSession();
    controls.setState({ playing: false, ready: false });
    controls.setWait(null);
    if (document.fullscreenElement && root.contains(document.fullscreenElement)) document.exitFullscreen?.().catch(() => {});
    player.hidden = true;
    form.hidden = false;
    submit.textContent = v.phase === 'left' ? tr('Rejoindre à nouveau') : tr('Rejoindre');
    leave.hidden = true;
    return;
  }
  form.hidden = true;
  leave.hidden = false;
  player.hidden = !STAGE.has(v.phase);
  const ready = v.phase === 'ready';
  controls.setState({ playing: v.playing, position: v.position, duration: v.duration, ready });
  subs?.tick(v.position);
  controls.setWait(ready ? roomWaitText(roomWait) : WAIT_TEXT[v.phase] || null);
  const gs = livePlayer ? livePlayer.stats() : null;
  controls.setInfo({
    rate: v.rateBps,
    bytesHost: gs ? gs.bytesFromHost : v.bytesReceived,
    bytesPeers: gs ? gs.bytesFromPeers : v.bytesFromPeers,
    videoCodec: gs ? gs.videoCodec : null,
    audioCodec: gs ? gs.audioCodec : null,
    bufferAhead: gs ? gs.bufferAhead : null,
  });
  controls.setBuffering(ready && !!gs && isUnderrun({ ahead: gs.bufferAhead, playing: v.playing, remaining: v.duration > 0 ? v.duration - v.position : undefined }));
  (root.querySelector('[data-pj-retry]') as HTMLElement).hidden = v.phase !== 'host-lost';
}

function roomWaitText(wait: PartyWait | null) {
  return wait && wait.who.length > 0 ? tr('En attente de {v}…', { v: wait.who.join(', ') }) : null;
}

const GRID_COLOR = '#64748b';

export function guestAvatarGridHTML(selected: string) {
  return '<fieldset class="pj-avs" data-pj-avatars><legend>' + tr('Ton avatar') + '</legend><div class="pj-avgrid" role="radiogroup" aria-label="' + tr('Avatar') + '">' +
    GUEST_AVATARS.map((value) => '<button type="button" role="radio" class="pj-av" data-pj-av="' + esc(value) + '" aria-checked="' + (value === selected ? 'true' : 'false') + '"' +
      ' aria-label="' + tr('Avatar') + ' ' + (GUEST_AVATARS.indexOf(value) + 1) + '"><span class="pj-avi"' + avatarAttrs(value, GRID_COLOR) + '></span></button>').join('') +
    '</div></fieldset>';
}

function newPlayer(Player: typeof GuestPlayer, callbacks: PlayerCallbacks) {
  const reporter = createBufferReporter({
    send: (ready, ahead) => session?.sendBuffering(ready, ahead),
    now: () => Date.now(),
  });
  const player = new Player({
    ...callbacks,
    onBuffer: (ahead) => {
      const st = player.getState();
      reporter.update({
        ahead,
        playing: st.playing,
        seeking: false,
        remaining: st.duration > 0 ? st.duration - st.position : undefined,
        resumeAhead: roomWait?.resumeAhead,
      });
    },
    onUserSeek: (pos) => {
      reporter.reset();
      callbacks.onUserSeek?.(pos);
    },
  });
  const destroy = player.destroy.bind(player);
  player.destroy = () => {
    reporter.stop();
    if (bufferReporter === reporter) bufferReporter = null;
    if (livePlayer === player) livePlayer = null;
    destroy();
  };
  bufferReporter = reporter;
  livePlayer = player;
  controls?.setVolume({ volume: player.getVolume(), muted: player.isMuted() });
  return player;
}

async function join(root: Element, roomId: string, token: string) {
  if (joining || session) return;
  const name = cleanPseudo((root.querySelector('[name="name"]') as HTMLInputElement).value);
  const status = root.querySelector('[data-pj-status]') as HTMLElement;
  if (!name) {
    status.textContent = tr('Choisis un pseudo (32 caractères au plus).');
    return;
  }
  let base: string;
  try {
    base = requireBase();
  } catch {
    status.textContent = tr('Serveur Laststream non configuré sur cet appareil.');
    return;
  }
  unlockAudio();
  joining = true;
  let entry = loadGuestSession(roomId);
  if (!entry) {
    status.textContent = tr('Entrée dans le salon…');
    try {
      const chosen = guestAvatarToSend(root.querySelector('[data-pj-av][aria-checked="true"]')?.getAttribute('data-pj-av'));
      const res = await enterPartyAsGuest(roomId, token, name, chosen);
      if (chosen) saveGuestAvatar(chosen);
      entry = { sessionToken: res.sessionToken, name: res.name, expiresAt: res.expiresAt, ...(res.avatar ? { avatar: res.avatar } : chosen ? { avatar: chosen } : {}) };
      saveGuestSession(roomId, entry);
    } catch (err) {
      joining = false;
      closeAudio();
      status.textContent = entryErrorText(err instanceof UserApiError ? err.code : 'network');
      return;
    }
  }
  status.textContent = tr('Chargement du lecteur…');
  let Player: typeof GuestPlayer;
  try {
    ({ GuestPlayer: Player } = await import('../relay/player/player'));
  } catch {
    joining = false;
    status.textContent = tr('Lecteur indisponible : recharge la page.');
    return;
  }
  joining = false;
  if (!root.isConnected) {
    closeAudio();
    return;
  }
  currentRoom = roomId;
  const url = socketUrl(base, guestWsPath(roomId, entry.sessionToken, entry.name));
  session = new GuestRelaySession({
    connect: async () => new WebSocket(url) as unknown as SocketLike,
    createPlayer: (callbacks) => newPlayer(Player, callbacks),
    canvas: root.querySelector('[data-pj-canvas]') as HTMLCanvasElement,
  });
  session.onWait((wait) => {
    roomWait = wait;
  });
  session.onWelcome(() => bufferReporter?.reset());
  setWho(root, entry.name || name);
  session.start();
  subsOff = session.onSubtitles((tracks) => subs?.setTracks(tracks));
  chat?.bind(session.chatPort());
  timer = setInterval(() => refresh(root), 250);
  refresh(root);
}

function leave(root: Element) {
  if (!session) return;
  session.leave();
  refresh(root);
}

export function showPartyJoin(roomId: string, token: string) {
  stopSession();
  destroyControls();
  (detailEl as HTMLElement).innerHTML = '<section class="pj" aria-labelledby="pj-title">' + // eslint-disable-line laststream/no-html-sink
    '<header class="pj-head"><h1 class="pj-title" id="pj-title" tabindex="-1">' + tr('Watch party') + '</h1><p class="pj-who" data-pj-who hidden></p>' +
    '<button type="button" class="btn btn-ghost btn-sm" data-pj-retry hidden aria-label="' + tr('Réessayer la liaison avec l’hôte') + '">' + tr('Réessayer') + '</button>' +
    '<button type="button" class="btn btn-ghost btn-sm" data-pj-leave hidden>' + tr('Quitter') + '</button></header>' +
    '<p class="pj-note">' + tr('Tu as reçu une invitation. Pas besoin de compte : choisis un pseudo et rejoins le salon.') + '</p>' +
    '<form class="pj-form" data-pj-form autocomplete="off">' +
    '<label class="pj-field">' + tr('Pseudo') + '<input name="name" type="text" maxlength="32" autocomplete="nickname" value="' + esc(loadGuestSession(roomId)?.name || '') + '" required></label>' +
    (loadGuestSession(roomId) ? '' : guestAvatarGridHTML(initialGuestAvatar())) +
    '<button type="submit" class="btn btn-primary" data-pj-join>' + tr('Rejoindre') + '</button></form>' +
    '<p class="pj-msg" role="status" data-pj-status></p>' +
    '<div class="pj-player" data-pj-player hidden>' +
    '<div class="pj-stage" data-pj-stage><canvas class="pj-canvas" data-pj-canvas aria-label="' + tr('Vidéo du salon') + '"></canvas></div></div>' +
    '</section>';
  const root = (detailEl as HTMLElement).querySelector('.pj') as HTMLElement;
  const stage = root.querySelector('[data-pj-stage]') as HTMLElement;
  controls = createGuestControls(stage, {
    onPlay: () => session?.play(),
    onPause: () => session?.pause(),
    onSeek: (t) => {
      if (session && lastView) session.seekBy(t - lastView.position);
    },
    onVolume: (volume) => livePlayer?.setVolume(volume),
    onMute: (muted) => livePlayer?.setMuted(muted),
  });
  subs = createGuestSubs(controls, { onOpen: () => chat?.close() });
  chat = createGuestChat(controls, { onOpen: () => subs?.closeMenu() });
  (root.querySelector('#pj-title') as HTMLElement).focus({ preventScroll: true });
  (root.querySelector('[data-pj-form]') as HTMLElement).addEventListener('submit', (e) => {
    e.preventDefault();
    join(root, roomId, token);
  });
  root.querySelectorAll('[data-pj-av]').forEach((b) => b.addEventListener('click', () => {
    root.querySelectorAll('[data-pj-av]').forEach((o) => o.setAttribute('aria-checked', o === b ? 'true' : 'false'));
  }));
  (root.querySelector('[data-pj-retry]') as HTMLElement).addEventListener('click', () => session?.retry());
  (root.querySelector('[data-pj-leave]') as HTMLElement).addEventListener('click', () => leave(root));
}
