import { describe, expect, it, vi } from 'vitest';

/** Notification push touchée sur Android (LAST-1701) : l'app s'ouvre sur la route interne du message, rien d'autre. */

const listeners: Record<string, (e: unknown) => void> = {};
vi.mock('@capacitor/core', () => ({
  Capacitor: { isNativePlatform: () => true, isPluginAvailable: (name: string) => name === 'LaststreamPush' },
  registerPlugin: () => ({ addListener: (event: string, cb: (e: unknown) => void) => { listeners[event] = cb; return Promise.resolve(); } }),
}));
vi.mock('@capacitor/app', () => ({ App: { addListener: vi.fn() } }));
vi.mock('../src/player/sessionLoader.js', () => ({ isPlayerFull: () => false, leavePlayer: vi.fn() }));
vi.mock('../src/ui/backStack.js', () => ({ hasLayers: () => false }));
vi.mock('../src/ui/router.js', () => ({ goBack: vi.fn() }));
vi.mock('../src/ui/state.js', () => ({ state: {} }));

describe('notification push touchée', () => {
  it('ouvre la route interne du message et ignore toute autre adresse', async () => {
    const { startAndroidBack } = await import('../src/ui/androidBack.js');
    startAndroidBack();
    location.hash = '#/home';
    listeners.open?.({ url: '#/retro/2026-11' });
    expect(location.hash).toBe('#/retro/2026-11');
    listeners.open?.({ url: 'javascript:alert(1)' });
    listeners.open?.({ url: 42 });
    listeners.open?.(undefined);
    expect(location.hash).toBe('#/retro/2026-11');
  });
});
