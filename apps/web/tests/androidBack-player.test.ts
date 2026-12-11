import { describe, expect, it, vi } from 'vitest';

/** Bouton Retour d'Android pendant la lecture : le lecteur décide (panneau, commandes en mode TV, puis sortie). */

const h = vi.hoisted(() => ({ back: undefined as undefined | ((e: unknown) => void), playerBack: vi.fn() }));
vi.mock('@capacitor/core', () => ({
  Capacitor: { isNativePlatform: () => true, isPluginAvailable: (name: string) => name === 'App' },
  registerPlugin: () => ({ addListener: () => Promise.resolve() }),
}));
vi.mock('@capacitor/app', () => ({ App: { addListener: (_: string, cb: (e: unknown) => void) => { h.back = cb; return Promise.resolve(); }, minimizeApp: vi.fn(async () => undefined) } }));
vi.mock('../src/player/sessionLoader', () => ({ isPlayerFull: () => true, playerBack: h.playerBack }));
vi.mock('../src/ui/backStack', () => ({ hasLayers: () => false }));
vi.mock('../src/ui/router.js', () => ({ goBack: vi.fn() }));
vi.mock('../src/ui/state.js', () => ({ state: {} }));

describe('Retour d’Android dans le lecteur', () => {
  it('passe la main au lecteur au lieu de le quitter directement', async () => {
    const { startAndroidBack } = await import('../src/ui/androidBack');
    startAndroidBack();
    h.back?.({ canGoBack: false });
    expect(h.playerBack).toHaveBeenCalledTimes(1);
  });
});
