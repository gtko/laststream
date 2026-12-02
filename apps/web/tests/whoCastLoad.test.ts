import { beforeEach, describe, expect, it, vi } from 'vitest';

const fetchFull = vi.fn();
vi.mock('../src/ui/ficheModel.js', () => ({ fetchFull: (...a: unknown[]) => fetchFull(...a) }));
vi.mock('../src/ui/device.js', () => ({ isTvDevice: () => false }));
vi.mock('../src/player/sessionClose.js', () => ({ closePlayer: vi.fn() }));
vi.mock('../src/player/sessionUi.js', () => ({ minimizePlayer: vi.fn() }));
vi.mock('../src/ui/catalog.js', () => ({ register: (x: unknown) => x, toItem: (x: unknown) => x }));
vi.mock('../src/ui/library.js', () => ({ inLater: () => false, toggleLaterToast: vi.fn() }));

const { S } = await import('../src/player/sessionState.js');
const who = await import('../src/player/sessionWho.js');

const CAST = [{ id: 1, name: 'A', role: 'R', photo: 'https://img/a.jpg' }];
const flush = () => new Promise((r) => setTimeout(r, 0));

describe('ensureWhoCast', () => {
  beforeEach(() => { fetchFull.mockReset(); });

  it('charge le casting quand la lecture démarre sans fiche, puis affiche le bouton', async () => {
    const setWhoAvailable = vi.fn();
    const p = { req: { type: 'movie', id: 42 }, model: null, engine: { kind: 'html' } } as Record<string, unknown>;
    Object.assign(S, { P: p, ui: { setWhoAvailable } });
    expect(who.whoAvailable(p)).toBe(false);
    fetchFull.mockResolvedValue({ cast: CAST });
    who.ensureWhoCast(p);
    await flush();
    expect(fetchFull).toHaveBeenCalledWith('movie', 42);
    expect(who.playerCast(p)).toEqual(CAST);
    expect(setWhoAvailable).toHaveBeenLastCalledWith(true);
  });

  it('prévient le lecteur natif', async () => {
    const setWho = vi.fn();
    const p = { req: { type: 'tv', id: 7 }, model: null, engine: { kind: 'native', setWho } } as Record<string, unknown>;
    Object.assign(S, { P: p, ui: { setWhoAvailable: vi.fn() } });
    fetchFull.mockResolvedValue({ cast: CAST });
    who.ensureWhoCast(p);
    await flush();
    expect(setWho).toHaveBeenCalledWith(true);
  });

  it('ne recharge rien si la fiche a déjà un casting, ni pour un titre d’addon', () => {
    who.ensureWhoCast({ req: { type: 'movie', id: 1 }, model: { cast: CAST } });
    who.ensureWhoCast({ req: { type: 'movie', id: 1 }, addon: { id: 'x' } });
    expect(fetchFull).not.toHaveBeenCalled();
  });
});

describe('préchargement des modèles pendant la lecture', () => {
  it('lecture en cours : les modèles se chargent une fois, quelques secondes après', async () => {
    const prepare = vi.fn(async () => {});
    vi.doMock('../src/faces/recognize', () => ({ prepare }));
    vi.useFakeTimers();
    const engine = { kind: 'html', state: () => ({ paused: false, time: 10 }) };
    const p = { req: { type: 'movie', id: 7 }, model: { cast: CAST }, engine } as Record<string, unknown>;
    Object.assign(S, { P: p });
    who.whoOnState(engine);
    who.whoOnState(engine);
    expect(prepare).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(8000);
    vi.useRealTimers();
    await flush();
    await flush();
    expect(prepare).toHaveBeenCalledTimes(1);
    Object.assign(S, { P: null });
  });
});
