// Version web simple (2026-12-05) : ni AVPlayer, ni serveur de streaming détecté tout seul ; le navigateur lit ce qu'il sait lire.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { avUsable } from '../src/player/avSupport';
import { serverAlive } from '../src/player/server';

afterEach(() => { vi.unstubAllGlobals(); localStorage.clear(); });

describe('version web simple', () => {
  it('AVPlayer coupé sur le web', () => {
    expect(avUsable()).toBe(false);
  });

  it('aucun sondage du serveur de streaming sans adresse réglée', async () => {
    const fetchSpy = vi.fn(async () => new Response('{}'));
    vi.stubGlobal('fetch', fetchSpy);
    expect(await serverAlive(Date.now() + 1e9)).toBe(false);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('une adresse réglée à la main reste utilisée', async () => {
    localStorage.setItem('laststream.streamingServer', 'http://192.168.1.10:11470');
    const fetchSpy = vi.fn(async () => new Response('{}', { headers: { 'content-type': 'application/json' } }));
    vi.stubGlobal('fetch', fetchSpy);
    expect(await serverAlive(Date.now() + 2e9)).toBe(true);
    expect(fetchSpy).toHaveBeenCalled();
  });
});
