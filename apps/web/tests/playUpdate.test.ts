import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/* Version Google Play : contrôle et lancement de la mise à jour par le Play Store (plugin natif simulé). */
const plugin = { check: vi.fn(), start: vi.fn() };

vi.mock('@capacitor/core', () => ({
  Capacitor: { isNativePlatform: () => true, isPluginAvailable: (n: string) => n === 'LaststreamPlayUpdate' },
  registerPlugin: (name: string) => (name === 'LaststreamPlayUpdate' ? plugin : {}),
}));

describe('mise à jour par le Play Store', () => {
  let ua: { mockRestore: () => void };
  beforeEach(() => {
    localStorage.clear();
    document.body.innerHTML = '';
    plugin.check.mockReset();
    plugin.start.mockReset();
    ua = vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Mozilla/5.0 (Linux; Android 16) LaststreamStore/play');
  });
  afterEach(() => ua.mockRestore());

  it('propose la version du Play Store, puis attend 24 h avant de revérifier', async () => {
    const { checkPlayUpdate, playUpdateSupported, updateSupported } = await import('../src/data/appUpdate');
    expect(playUpdateSupported()).toBe(true);
    expect(updateSupported()).toBe(false);
    plugin.check.mockResolvedValue({ available: true, versionCode: 2026121301 });
    await expect(checkPlayUpdate({ now: 1000 })).resolves.toBe(2026121301);
    await expect(checkPlayUpdate({ now: 2000 })).resolves.toBeNull();
    expect(plugin.check).toHaveBeenCalledTimes(1);
  });

  it('rien quand l’app est à jour, la version écartée ou le Play Store absent', async () => {
    const { checkPlayUpdate, dismissPlay } = await import('../src/data/appUpdate');
    plugin.check.mockResolvedValue({ available: false, versionCode: 0 });
    await expect(checkPlayUpdate({ force: true })).resolves.toBeNull();
    plugin.check.mockResolvedValue({ available: true, versionCode: 7 });
    dismissPlay(7);
    await expect(checkPlayUpdate({ now: 5 })).resolves.toBeNull();
    await expect(checkPlayUpdate({ force: true })).resolves.toBe(7);
    plugin.check.mockRejectedValue(new Error('pas de Play Store'));
    await expect(checkPlayUpdate({ force: true })).resolves.toBeNull();
  });

  it('ouvre l’écran du Play Store ; refus ou erreur → false', async () => {
    const { startPlayUpdate } = await import('../src/data/appUpdate');
    plugin.start.mockResolvedValue({ started: true });
    await expect(startPlayUpdate()).resolves.toBe(true);
    plugin.start.mockRejectedValue({ code: 'cancelled' });
    await expect(startPlayUpdate()).resolves.toBe(false);
  });

  it('au lancement, le bandeau Play s’affiche quand une version attend', async () => {
    plugin.check.mockResolvedValue({ available: true, versionCode: 9 });
    const { initUpdateBanner } = await import('../src/ui/update-banner');
    const destroy = initUpdateBanner();
    await vi.waitFor(() => expect(document.querySelector('.upd-banner')?.textContent).toContain('Une nouvelle version'));
    destroy();
    expect(document.querySelector('.upd-banner')).toBeNull();
  });
});
