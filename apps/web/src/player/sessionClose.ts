import { closeCompare } from './sessionPicture';
import { chaptersFlush } from './chapterHub';
import { emitDataEvent } from '../data/events';
import { showRatePrompt } from '../ui/rate';
import { onWatched } from '../downloads/afterWatch';
import { setShellFullscreen, setShellPip } from './shell';
import { partyBridge } from '../party/bridge';
import { setPresenceMedia } from '../data/presenceV2';
import { forgetExternal } from './externalScreen';
import { endCasting } from './sessionCast';
import { releaseLocal, stopWebAudio } from './sessionPlay';
import { stopNotes, stopSocialPlayback } from './sessionSocial';
import { closeClip } from './sessionClip';
import { S } from './sessionState';
import { saveProgress, stopTicks } from './sessionTick';
import { stopAutoSync } from './sessionTracks';
import { resetMini } from './sessionUi';
import { forgetWho } from './sessionWho';
import * as playerState from './playerState';
import type { NativeEngine } from './engines';
import type { PlayerEngine, PlayerUI } from './sessionTypes';


export async function teardown(silent: boolean): Promise<void> {
  const p = S.P;
  if (!p) return;
  const ui = S.ui as PlayerUI;
  const fromMini = ui.isMini();
  stopNotes(p);
  forgetWho();
  if (S.bubble) S.bubble.stop();
  closeClip();
  stopSocialPlayback(silent);
  if (!silent) S.nativeMini = false;
  resetMini();
  saveProgress(true);
  chaptersFlush(p);
  endCasting(p, 'close');
  stopTicks();
  clearTimeout(p.resumeTimer as ReturnType<typeof setTimeout>);
  if (p.race) { p.race.cancel(); p.race = null; }
  stopAutoSync();
  if (S.thumbs) S.thumbs.reset();
  if (S.feed) S.feed.reset();
  if (S.rangeFeed) S.rangeFeed.reset();
  stopWebAudio(p);
  forgetExternal();
  const eng = p.engine as PlayerEngine;
  try { if (silent && eng.kind === 'native') (eng as NativeEngine).detach(); else eng.destroy(); } catch (_) {}
  releaseLocal(p);
  if (p.deleteAfterWatch) { const d = p.deleteAfterWatch; p.deleteAfterWatch = null; void onWatched(d.key, d.season, d.episode).catch(() => {}); }
  if (document.pictureInPictureElement) { try { await document.exitPictureInPicture(); } catch (_) {} }
  S.P = null;
  emitDataEvent({ kind: 'player' });
  partyBridge.sessionClosed(silent);
  if (!silent) {
    setPresenceMedia(null);
    if (document.fullscreenElement) { try { await document.exitFullscreen(); } catch (_) {} }
    if (await ui.hide(fromMini)) {
      document.body.classList.remove('modal-open', 'lp-open');
      playerState.set({ open: false, mini: false });
    }
  }
}

export function closePlayer() {
  if (!S.P) return;
  closeCompare();
  if (S.shell && S.shellFullscreen) { S.shellFullscreen = false; setShellFullscreen(S.shell, false); }
  if (S.shell && S.shellPip) setShellPip(S.shell, false);
  const p = S.P;
  const watched = p.watchedMarked;
  const key = p.req.key;
  const opener = p.opener;
  teardown(false).then(() => {
    if (!S.P && opener instanceof HTMLElement && opener.isConnected) opener.focus({ preventScroll: true });
    if (!S.P && watched && !p.finished && !p.addon) setTimeout(() => showRatePrompt(key), 600);
  });
}

export const isPlayerOpen = () => !!S.P;
