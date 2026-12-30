import { HtmlEngine, type NativeEngine } from './engines';
import { onNativeWhoCast, onNativeWhoFrame, onNativeWhoPerson, whoAutoEnabled, whoOnState } from './sessionWho';
import { isTvDevice } from '../ui/device';
import { MINI_ON_EXIT_KEY, exitMode, minimizeExits, miniOnExitEnabled } from './mini';
import { connectShell, setShellFullscreen, startShellDrag } from './shell';
import { androidDevice, connectAndroidMpv, setAndroidDevice } from './androidMpv';
import { hlsMasterUrl, newSessionId, serverBase } from './server';
import { Thumbs } from './thumbview';
import { debrid, PROVIDER_LABEL } from '../sources/debridClient';
import './extrasStyles';
import { createPlayerUI } from './ui';
import { createMessageBubble } from './messageBubble';
import { openConversation, openSidebar } from '../ui/socialSidebar';
import { mountPartyPanel, setPartyPanelDocked, togglePartyPanel } from '../ui/partypanel';
import { getState as getSocialState, sendMessage as sendSocialMessage, subscribe as subscribeSocial } from '../data/socialStore';
import { onAction, onKey, panelData, playEpisode, playerFeedbackContext, seekTo, sendSegment, togglePlay } from './sessionActions';
import type { ActionData } from './sessionActions';
import type { MarkKind } from './skip';
import { setFeedbackContext } from '../data/feedback';
import { closePlayer } from './sessionClose';
import { failover, retryOnAv, retryOnLibvlc } from './sessionFailover';
import { externalAfterError } from './externalScreen';
import { onNativeSource, onNativeTrack, syncNative } from './sessionNative';
import { ensureEpisodes } from './sessionOpen';
import { deleteReaction, editReaction, onCinema, onNativeReact, onNativeReply, onNativeReplyText, partyAdapter, postReact, socialHidden } from './sessionSocial';
import { S, AUTOPIP_KEY, getCaps, miniState, storeGet, storeSet } from './sessionState';
import { addonThumb, cancelAddonThumb, rangeThumb, thumbsAllowedNow, thumbSourceOf } from './sessionThumbs';
import * as playerState from './playerState';
import { nudgeTick, onEnded, refreshUI, saveProgress, syncTicks, ticksAsleep } from './sessionTick';
import { savePausedPosition, schedulePausedSave, watchRemoteResume } from './remoteResume';
import { ensureExternalSubs, onReady, onTracks } from './sessionTracks';
import { reopenTracksEvent } from './sessionReopen';
import { partyBridge } from '../party/bridge';
import { toast as pageToast } from '../ui/dom';
import { t as tr } from '../i18n';
import type { Rect } from './mini';
import type { ShellTransport } from './shell';
import type { PlayerEngine, PlayerUI } from './sessionTypes';

type EngineEvent = { message?: string; season?: number | string; episode?: number | string } | null;
type LevelKind = 'volume' | 'brightness';
interface ShellWindowState { isFullscreen?: unknown; fullscreen?: unknown; pip?: unknown }
const ui = (): PlayerUI => S.ui as PlayerUI;


export function ensureUI() {
  if (S.ui) return;
  setFeedbackContext('lecteur', playerFeedbackContext);
  S.ui = createPlayerUI({
    action: (act: string, data: unknown) => { onAction(act, data as ActionData); nudgeTick(); },
    seekTo: (t: number) => seekTo(t),
    setVolume: (v: number) => { if (S.P && S.P.engine) { S.P.engine.setMuted(false); S.P.engine.setVolume(v); rememberVolume(v); } },
    deviceLevel: (kind: LevelKind) => deviceLevel(kind),
    setDeviceLevel: (kind: LevelKind, v: number) => setDeviceLevel(kind, v),
    canBrightness: () => !!S.shell && S.shell.kind === 'android',
    panelData,
    panelOpened: (name: string) => {
      if (name === 'tracks') ensureExternalSubs();
      if (name === 'episodes') ensureEpisodes(S.P && S.P.cur.season, true);
    },
    panelClosed: (name: string) => { if (name === 'sources' && S.P && !S.P.view) closePlayer(); },
    thumb: (t: number) => {
      if (!S.P || !S.P.view) return;
      const mode = thumbSourceOf(S.P).mode;
      if (mode === 'range') rangeThumb(t);
      else if (mode === 'addon') addonThumb(t);
      else if (S.thumbs) S.thumbs.request(t);
    },
    thumbCancel: () => { if (S.thumbs) S.thumbs.cancel(); cancelAddonThumb(); },
    miniState,
    miniLayout: onMiniLayout,
    react: postReact,
    myPid: () => { const me = getSocialState().me; return me ? me.pid : null; },
    editNote: editReaction,
    deleteNote: deleteReaction,
    markSend: (kind: string, start: number, end: number) => sendSegment(kind as MarkKind, start, end, false),
    cinema: onCinema,
  });
  miniState.onChange(applyMini);
  debrid().setHandlers({ onSwitch: (from, to) => ui().toast(tr('{v} indisponible → {v2}', { v: PROVIDER_LABEL[from], v2: PROVIDER_LABEL[to] }), 6000) });
  mountPartyPanel(S.ui.root, { adapter: () => partyAdapter() });
  S.thumbs = new Thumbs(S.ui.thumbCanvas, {
    allowed: () => thumbsAllowedNow(),
    duration: () => (S.P && S.P.engine ? S.P.engine.state().duration : 0),
    source: async () => {
      const p = S.P as NonNullable<typeof S.P>;
      const src = thumbSourceOf(p);
      if (src.mode === 'direct') return { url: p.mediaUrl, hls: false };
      if (src.mode === 'hls') return { url: hlsMasterUrl(p.mediaBase || serverBase(), newSessionId(), p.mediaUrl, getCaps(), src.forceTranscoding, src.maxWidth), hls: true };
      return null;
    },
  });
  S.html = new HtmlEngine(S.ui.video);
  S.html.pixelsWanted = () => isTvDevice() && whoAutoEnabled();
  bindEngine(S.html);
  bindShell();
  const v = Number(storeGet('laststream.player.volume'));
  if (Number.isFinite(v) && storeGet('laststream.player.volume') !== null) S.ui.video.volume = Math.min(1, Math.max(0, v));
  S.ui.video.autoPictureInPicture = storeGet(AUTOPIP_KEY) === '1';
  S.ui.setPipAvailable(S.html.supportsPip());
  document.addEventListener('keydown', onKey, true);
  S.bubble = createMessageBubble(S.ui.root, {
    getState: getSocialState, subscribe: subscribeSocial, send: sendSocialMessage, openConversation,
    enabled: () => !socialHidden().has('bubbles'),
  });
  S.ui.root.addEventListener('mousedown', (e) => {
    if (!S.shell || !S.shellPip || e.button !== 0) return;
    if (e.target instanceof Element && e.target.closest('button, input, [data-seek]')) return;
    e.preventDefault();
    startShellDrag(S.shell);
  }, true);
  document.addEventListener('fullscreenchange', () => { if (S.P) refreshUI(); });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && S.P) saveProgress(true);
    if (S.P) syncTicks();
  });
  window.addEventListener('pagehide', () => { if (S.P) saveProgress(true); });
  watchRemoteResume();
  window.addEventListener('popstate', () => { if (isPlayerFull()) leavePlayer(); });
}

export const canMinimize = () => !!S.P && !!S.P.view && !!S.P.engine && !(S.shell && S.shellPip) && !isTvDevice();

export function minimizePlayer() {
  if (!canMinimize()) return false;
  const exits = minimizeExits({ docFullscreen: !!document.fullscreenElement, shell: !!S.shell, shellFullscreen: S.shellFullscreen });
  if (exits.exitDoc) document.exitFullscreen().catch(() => {});
  if (exits.exitShell) { S.shellFullscreen = false; setShellFullscreen(S.shell as ShellTransport, false); }
  saveProgress(true);
  const engine = (S.P as NonNullable<typeof S.P>).engine as PlayerEngine;
  const native = engine.kind === 'native';
  const ok = miniState.minimize();
  if (ok && native) (engine as NativeEngine).minimize().then((on: boolean) => { if (!on && S.nativeMini) { S.nativeMini = false; miniState.expand(); } });
  return ok;
}

export const isPlayerFull = () => !!(S.P && S.P.view && !miniState.mini);

export function leavePlayer() {
  if (!S.P) return;
  const st = S.P.view && S.P.engine ? S.P.engine.state() : null;
  const mode = exitMode({
    canMinimize: canMinimize(),
    enabled: miniOnExitEnabled(storeGet(MINI_ON_EXIT_KEY)),
    paused: !!(st && st.paused) && !S.P.casting,
    ended: !!(st && st.ended) || !!S.P.finished,
  });
  if (mode === 'minimize' && minimizePlayer()) return;
  closePlayer();
}

export function expandPlayer() {
  if (S.nativeMini && S.nativeEng) S.nativeEng.expand();
  return miniState.expand();
}

export function resetMini() {
  if (S.nativeMini) return;
  miniState.reset();
}

function onMiniLayout(video: Rect): void {
  S.lastMiniRect = video;
  if (S.mpv) S.mpv.setMini(video);
}

function applyMini(on: boolean): void {
  if (!S.ui) return;
  S.nativeMini = on && !!S.P && !!S.P.engine && S.P.engine.kind === 'native';
  S.ui.root.classList.toggle('is-native-mini', S.nativeMini);
  setPartyPanelDocked(S.nativeMini);
  playerState.set({ mini: on });
  try { S.ui.setMini(on); } catch (err) { console.warn('[player] mini', err); }
  document.body.classList.toggle('modal-open', !on && !!S.P);
  if (on) {
    const a = document.activeElement;
    if (a instanceof HTMLElement && S.ui.root.contains(a)) a.blur();
    const opener = S.P && S.P.opener;
    if (opener instanceof HTMLElement && opener.isConnected) opener.focus({ preventScroll: true });
  } else {
    if (S.mpv) S.mpv.setMini(null);
    S.lastMiniRect = null;
    if (S.P) { S.ui.wake(); S.ui.focusFirst(); }
  }
}

function bindShell() {
  connectShell().then((t) => t || connectAndroidMpv()).then((t) => {
    if (!t) return;
    S.shell = t;
    t.on('media-key', (action) => {
      if (!S.P || !S.P.view) return;
      if (action === 'play-pause') togglePlay();
      else if (action === 'next-track') onAction('next');
      else if (action === 'previous-track') seekTo(0);
    });
    t.on('win-visibility-changed', (a: unknown) => { const v = a as ShellWindowState | null; if (v && typeof v.isFullscreen === 'boolean') { S.shellFullscreen = v.isFullscreen; if (S.P) refreshUI(); } });
    t.on('win-pip-changed', (a: unknown) => { const v = a as ShellWindowState | null;
      if (!v || typeof v.pip !== 'boolean') return;
      S.shellPip = v.pip as boolean;
      if (S.shellPip) S.shellFullscreen = false;
      if (S.ui) S.ui.root.classList.toggle('is-pip', S.shellPip);
      if (S.P) refreshUI();
    });
    t.on('win-set-visibility', (a: unknown) => { const v = a as ShellWindowState | null; if (v && typeof v.fullscreen === 'boolean') { S.shellFullscreen = v.fullscreen; if (S.P) refreshUI(); } });
  });
}

export const rememberVolume = (v: number) => storeSet('laststream.player.volume', String(v));

async function deviceLevel(kind: LevelKind): Promise<number | null> {
  if (S.shell && S.shell.kind === 'android') {
    const d = await androidDevice();
    if (d) return kind === 'brightness' ? (d.brightness >= 0 ? d.brightness : 0.5) : d.volume;
  }
  if (kind !== 'volume' || !S.P || !S.P.engine) return null;
  const st = S.P.engine.state();
  return st.muted ? 0 : st.volume;
}

let levelSend: { kind: LevelKind; v: number } | null = null;
function setDeviceLevel(kind: LevelKind, v: number): void {
  if (S.shell && S.shell.kind === 'android') {
    const busy = !!levelSend;
    levelSend = { kind, v };
    if (!busy) void flushLevel();
    return;
  }
  if (kind === 'volume' && S.P && S.P.engine) { S.P.engine.setMuted(false); S.P.engine.setVolume(v); rememberVolume(v); }
}

async function flushLevel() {
  while (levelSend) {
    const { kind, v } = levelSend;
    await setAndroidDevice(kind === 'brightness' ? { brightness: v } : { volume: v });
    if (levelSend && levelSend.kind === kind && levelSend.v === v) levelSend = null;
  }
}

export function bindEngine(e: PlayerEngine): void {
  let wasPaused: boolean | null = null;
  e.on('state', () => {
    if (!S.P || S.P.engine !== e) return;
    refreshUI();
    const st = e.state();
    const paused = !!st.paused;
    if (paused && wasPaused === false) savePausedPosition();
    if (paused !== wasPaused) syncTicks();
    else if (paused) { nudgeTick(); schedulePausedSave(); }
    else if (ticksAsleep()) saveProgress(false, st);
    wasPaused = paused;
    whoOnState(e);
  });
  e.on('ended', () => { if (S.P && S.P.engine === e) onEnded(); });
  e.on('error', (err: EngineEvent) => {
    if (!S.P || S.P.engine !== e) return;
    const msg = err && err.message ? err.message : 'inconnue';
    if (externalAfterError(S.P, msg)) return;
    if (retryOnAv(S.P, e, msg)) return;
    if (retryOnLibvlc(S.P, e)) return;
    failover(tr('Erreur de lecture ({msg})', { msg }));
  });
  e.on('tracks', () => { if (S.P && S.P.engine === e) { reopenTracksEvent(S.P); onTracks(); } });
  e.on('ready', () => { if (S.P && S.P.engine === e) { S.P.videoReady = true; onReady(); } });
  e.on('closed', () => { if (S.P && S.P.engine === e) closePlayer(); });
  e.on('next', () => { if (S.P && S.P.engine === e) onAction('next'); });
  e.on('trackChanged', (d: EngineEvent) => { if (S.P && S.P.engine === e) onNativeTrack(d as Parameters<typeof onNativeTrack>[0]); });
  e.on('mini', (on: boolean) => { if (S.P && S.P.engine === e) { if (on) { saveProgress(true); miniState.minimize(); } else { S.nativeMini = false; miniState.expand(); } } });
  e.on('selectSource', (d: EngineEvent) => { if (S.P && S.P.engine === e) onNativeSource(d as Parameters<typeof onNativeSource>[0]); });
  e.on('openParty', () => {
    if (!S.P || S.P.engine !== e) return;
    if (partyBridge.available() && !S.P.addon) togglePartyPanel(true);
    else pageToast(tr('Watch party indisponible pour cette lecture'));
  });
  e.on('openFriends', () => { if (S.P && S.P.engine === e) openSidebar(); });
  e.on('whoFrame', (d: EngineEvent) => { void onNativeWhoFrame(e, d as Parameters<typeof onNativeWhoFrame>[1]); });
  e.on('whoPerson', (d: EngineEvent) => { if (S.P && S.P.engine === e) onNativeWhoPerson(d as Parameters<typeof onNativeWhoPerson>[0]); });
  e.on('whoCast', () => { if (S.P && S.P.engine === e) onNativeWhoCast(); });
  e.on('selectEpisode', (d: NonNullable<EngineEvent>) => { if (S.P && S.P.engine === e) playEpisode(Number(d.season), Number(d.episode)); });
  e.on('loadSeason', (d: NonNullable<EngineEvent>) => { if (S.P && S.P.engine === e) ensureEpisodes(Number(d.season)).then(syncNative); });
  e.on('react', (d: EngineEvent) => { if (S.P && S.P.engine === e) onNativeReact(d); });
  e.on('reply', (d: EngineEvent) => { if (S.P && S.P.engine === e) onNativeReply(d); });
  e.on('replyText', (d: EngineEvent) => { if (S.P && S.P.engine === e) onNativeReplyText(d); });
  e.on('socialError', (d: EngineEvent) => { if (S.P && S.P.engine === e && d && d.message) ui().toast(String(d.message), 3500); });
  e.on('notice', (d: EngineEvent) => { if (S.P && S.P.engine === e && d && d.message) ui().toast(String(d.message), 9000, { label: tr('Recharger'), run: () => location.reload() }); });
}
