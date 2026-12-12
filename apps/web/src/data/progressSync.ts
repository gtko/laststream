/* Reprise synchronisée entre appareils : la progression écrite sur la TV arrive en direct sur le téléphone et le PC (trames du
 * serveur sur la WebSocket du profil, voir ownSync), et chaque retour dans l'app relit le compte, sur toutes les pages. Sans
 * canal temps réel (profil enfant, serveur auto-hébergé, connexion coupée), le compte est relu toutes les 20 s, app visible. */

import { isServerMode, refreshRemote } from './auth';
import { onOwnSync, type OwnProgress, type OwnSyncEvent } from './ownSync';
import { getState as socialState } from './socialStore';
import { userStore, type UserStore } from './userStore';

/** Événement de fenêtre émis quand une reprise d'un autre appareil change le cache (détail : la progression reçue). */
export const REMOTE_PROGRESS_EVENT = 'ls:remote-progress';
/** Écart minimal entre deux relectures du compte déclenchées par un retour dans l'app. */
export const FOREGROUND_GAP_MS = 3_000;
/** Relecture de repli quand le canal temps réel n'est pas ouvert. */
export const FALLBACK_POLL_MS = 20_000;

/** Applique une trame de synchro au cache ; vrai si quelque chose a changé (un écho de cet appareil ne change rien). */
export function applyOwnSync(ev: OwnSyncEvent, store: Pick<UserStore, 'applyRemoteProgress' | 'hideRemoteContinue'> = userStore): boolean {
  if (ev.t === 'continue_hidden') return store.hideRemoteContinue?.((ev.type === 'series' ? 'tv:' : 'movie:') + ev.tmdbId) ?? false;
  const changed = store.applyRemoteProgress?.(ev.item) ?? false;
  if (changed && typeof window !== 'undefined') window.dispatchEvent(new CustomEvent<OwnProgress>(REMOTE_PROGRESS_EVENT, { detail: ev.item }));
  return changed;
}

export interface ProgressSyncDeps {
  now: () => number;
  visible: () => boolean;
  liveOpen: () => boolean;
  serverMode: () => boolean;
  pull: () => Promise<void>;
  every: (fn: () => void, ms: number) => void;
}

const browserDeps = (): ProgressSyncDeps => ({
  now: Date.now,
  visible: () => !document.hidden,
  liveOpen: () => socialState().live === 'open',
  serverMode: isServerMode,
  pull: refreshRemote,
  every: (fn, ms) => { setInterval(fn, ms); },
});

/**
 * Relecture du compte au retour dans l'app (`foreground`) et repli périodique (`tick`, ignoré quand le canal temps réel est
 * ouvert). Au plus une relecture toutes les 3 s ; une erreur réseau est silencieuse (le cache reste affiché).
 */
export function createPuller(d: ProgressSyncDeps): { foreground: () => void; tick: () => void } {
  let last = -Infinity;
  const pull = (): void => {
    if (!d.serverMode() || !d.visible() || d.now() - last < FOREGROUND_GAP_MS) return;
    last = d.now();
    d.pull().catch(() => undefined);
  };
  return { foreground: pull, tick: () => { if (!d.liveOpen()) pull(); } };
}

let started = false;

/** Branche la synchro (une fois, à l'amorçage de l'app). */
export function startProgressSync(d: ProgressSyncDeps = browserDeps()): void {
  if (started) return;
  started = true;
  onOwnSync((ev) => { applyOwnSync(ev); });
  const p = createPuller(d);
  // « resume » : WebView Capacitor qui reprend (Android) ; visibilitychange et focus : navigateur et coque Windows.
  document.addEventListener('resume', p.foreground);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) p.foreground(); });
  window.addEventListener('focus', p.foreground);
  d.every(p.tick, FALLBACK_POLL_MS);
}
