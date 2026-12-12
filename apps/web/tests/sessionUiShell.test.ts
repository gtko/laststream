// Interface du lecteur : rappels branchés sur createPlayerUI, événements de la coque Windows et réduction en miniature.
import { beforeEach, describe, expect, it, vi } from 'vitest';

let hooks: Record<string, (...a: unknown[]) => unknown> = {};
const shellHandlers = new Map<string, (v: unknown) => void>();
const seekTo = vi.fn();
const sendSegment = vi.fn();
const setShellFullscreen = vi.fn();
const transport = { kind: 'webview2', send: vi.fn(), on: (ev: string, fn: (v: unknown) => void) => { shellHandlers.set(ev, fn); } };

vi.mock('../src/player/ui', () => ({
  createPlayerUI: (h: Record<string, (...a: unknown[]) => unknown>) => {
    hooks = h;
    const root = document.createElement('div');
    document.body.appendChild(root);
    return {
      root, video: document.createElement('video'), thumbCanvas: document.createElement('canvas'), toast: vi.fn(), setPipAvailable: vi.fn(), syncFeedback: vi.fn(),
      setMini: vi.fn(), wake: vi.fn(), focusFirst: vi.fn(),
    };
  },
}));
vi.mock('../src/player/engines', () => ({ HtmlEngine: class { kind = 'html'; on() { return this; } supportsPip() { return false; } } }));
vi.mock('../src/player/thumbview', () => ({ Thumbs: class { request() {} cancel() {} } }));
vi.mock('../src/player/messageBubble', () => ({ createMessageBubble: () => ({ start() {} }) }));
vi.mock('../src/sources/debridClient', () => ({ debrid: () => ({ setHandlers: vi.fn() }), PROVIDER_LABEL: {} }));
vi.mock('../src/ui/socialSidebar.js', () => ({ openConversation: vi.fn(), openSidebar: vi.fn() }));
vi.mock('../src/ui/partypanel.js', () => ({ mountPartyPanel: vi.fn(), setPartyPanelDocked: vi.fn(), togglePartyPanel: vi.fn() }));
vi.mock('../src/player/sessionActions', () => ({
  onAction: vi.fn(), onKey: vi.fn(), panelData: vi.fn(), playEpisode: vi.fn(), playerFeedbackContext: vi.fn(), seekTo, sendSegment, togglePlay: vi.fn(),
}));
vi.mock('../src/player/sessionWho', () => ({ onNativeWhoCast: vi.fn(), onNativeWhoFrame: vi.fn(), onNativeWhoPerson: vi.fn(), whoOnState: vi.fn() }));
vi.mock('../src/player/sessionSocial', () => ({
  deleteReaction: vi.fn(), editReaction: vi.fn(), onCinema: vi.fn(), onNativeReact: vi.fn(), onNativeReply: vi.fn(), onNativeReplyText: vi.fn(),
  partyAdapter: vi.fn(), postReact: vi.fn(), socialHidden: () => new Set(),
}));
vi.mock('../src/player/sessionTracks', () => ({ ensureExternalSubs: vi.fn(), onReady: vi.fn(), onTracks: vi.fn() }));
vi.mock('../src/player/sessionTick', () => ({ nudgeTick: vi.fn(), onEnded: vi.fn(), refreshUI: vi.fn(), saveProgress: vi.fn(), syncTicks: vi.fn(), ticksAsleep: () => false }));
vi.mock('../src/player/sessionClose', () => ({ closePlayer: vi.fn() }));
vi.mock('../src/player/sessionOpen', () => ({ ensureEpisodes: vi.fn() }));
vi.mock('../src/player/sessionFailover', () => ({ failover: vi.fn(), retryOnAv: vi.fn(), retryOnLibvlc: vi.fn() }));
vi.mock('../src/player/externalScreen', () => ({ externalAfterError: vi.fn() }));
vi.mock('../src/player/sessionNative', () => ({ onNativeSource: vi.fn(), onNativeTrack: vi.fn(), syncNative: vi.fn() }));
vi.mock('../src/ui/dom', () => ({ toast: vi.fn() }));
vi.mock('../src/player/shell', async (orig) => ({ ...(await orig<Record<string, unknown>>()), connectShell: () => Promise.resolve(transport), setShellFullscreen, startShellDrag: vi.fn() }));

const { ensureUI, leavePlayer, minimizePlayer } = await import('../src/player/sessionUi');
const { S, miniState } = await import('../src/player/sessionState');
import type { PlayerSession } from '../src/player/sessionTypes';

ensureUI();
await vi.waitFor(() => expect(shellHandlers.size).toBeGreaterThan(0));

beforeEach(() => { seekTo.mockClear(); sendSegment.mockClear(); setShellFullscreen.mockClear(); miniState.reset(); });

describe('rappels de l’interface', () => {
  it('saut, volume du lecteur et marque de segment passent à la session', async () => {
    const engine = { kind: 'html', setMuted: vi.fn(), setVolume: vi.fn(), state: () => ({ muted: false, volume: 0.3 }) };
    S.P = { engine, view: {} } as unknown as PlayerSession;
    hooks.seekTo!(12);
    expect(seekTo).toHaveBeenCalledWith(12);
    expect(await hooks.deviceLevel!('volume')).toBe(0.3);
    expect(await hooks.deviceLevel!('brightness')).toBeNull();
    hooks.setDeviceLevel!('volume', 0.7);
    expect(engine.setVolume).toHaveBeenCalledWith(0.7);
    hooks.markSend!('intro', 1, 30);
    expect(sendSegment).toHaveBeenCalledWith('intro', 1, 30, false);
  });
});

describe('coque Windows', () => {
  it('plein écran et image dans l’image suivent la fenêtre', () => {
    S.P = null;
    shellHandlers.get('win-visibility-changed')!({ isFullscreen: true });
    expect(S.shellFullscreen).toBe(true);
    shellHandlers.get('win-set-visibility')!({ fullscreen: false });
    expect(S.shellFullscreen).toBe(false);
    shellHandlers.get('win-pip-changed')!({ pip: true });
    expect(S.shellPip).toBe(true);
    expect(S.ui!.root.classList.contains('is-pip')).toBe(true);
    shellHandlers.get('win-pip-changed')!({ pip: false });
    expect(S.shellPip).toBe(false);
    shellHandlers.get('win-pip-changed')!(null);
    expect(S.shellPip).toBe(false);
  });
});

describe('miniature', () => {
  it('plein écran de la coque quitté, lecteur natif réduit puis remis en grand si sa vignette manque', async () => {
    const minimize = vi.fn(() => Promise.resolve(false));
    const opener = document.createElement('button');
    document.body.appendChild(opener);
    S.P = { engine: { kind: 'native', minimize }, view: {}, opener } as unknown as PlayerSession;
    S.shellFullscreen = true;
    expect(minimizePlayer()).toBe(true);
    expect(setShellFullscreen).toHaveBeenCalledWith(transport, false);
    expect(S.shellFullscreen).toBe(false);
    expect(minimize).toHaveBeenCalled();
    expect(document.activeElement).toBe(opener);
    await vi.waitFor(() => expect(miniState.mini).toBe(false));
  });

  it('mode TV : jamais de vignette flottante, Retour ferme le lecteur', async () => {
    const { closePlayer } = await import('../src/player/sessionClose');
    const state = vi.fn(() => ({ paused: false, ended: false }));
    S.P = { engine: { kind: 'html', state }, view: {} } as unknown as PlayerSession;
    S.shellFullscreen = false;
    localStorage.setItem('laststream.ui.tv', '1');
    try {
      expect(minimizePlayer()).toBe(false);
      vi.mocked(closePlayer).mockClear();
      leavePlayer();
      expect(closePlayer).toHaveBeenCalled();
      expect(miniState.mini).toBe(false);
    } finally {
      localStorage.removeItem('laststream.ui.tv');
    }
  });
});
