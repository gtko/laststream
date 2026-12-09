/* Chromecast depuis le lecteur : bouton selon les appareils, envoi à la bonne position, écran de diffusion, retour ici. */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const cast = vi.hoisted(() => ({
  avail: null as null | ((ok: boolean) => void),
  start: vi.fn(async (_m: unknown): Promise<string> => 'Salon'),
  stop: vi.fn(),
  toggle: vi.fn(),
  seek: vi.fn(),
  onState: null as null | ((s: { time: number; duration: number; paused: boolean }) => void),
  onEnd: null as null | ((finished: boolean) => void),
  unfollow: vi.fn(),
}));
vi.mock('../src/player/cast', () => ({
  watchCastAvailability: async (fn: (ok: boolean) => void) => { cast.avail = fn; },
  startCast: cast.start,
  stopCast: cast.stop,
  remoteTogglePlay: cast.toggle,
  remoteSeek: cast.seek,
  followRemote: async (onState: typeof cast.onState, onEnd: typeof cast.onEnd) => { cast.onState = onState; cast.onEnd = onEnd; return cast.unfollow; },
}));
const tick = vi.hoisted(() => ({ markWatched: vi.fn(), refreshUI: vi.fn(), saveProgress: vi.fn(), syncTicks: vi.fn() }));
vi.mock('../src/player/sessionTick.js', () => tick);
const party = vi.hoisted(() => ({ active: false }));
vi.mock('../src/party/bridge', () => ({ partyBridge: { isActive: () => party.active } }));

const { S } = await import('../src/player/sessionState');
const { castAction, castSeekBy, castSourceChanged, endCasting, isCasting } = await import('../src/player/sessionCast');
import type { PlayerSession, PlayerUI } from '../src/player/sessionTypes';

const ui = { setCastAvailable: vi.fn(), setCasting: vi.fn(), toast: vi.fn() };
const flush = () => new Promise((r) => setTimeout(r, 0));

function session(over: Record<string, unknown> = {}): PlayerSession {
  const st = { time: 42, duration: 600, paused: false };
  const engine = {
    kind: 'html', state: () => st, play: vi.fn(() => { st.paused = false; }), pause: vi.fn(() => { st.paused = true; }), seek: vi.fn(),
  };
  return {
    view: { index: 0 }, engine, mediaUrl: 'https://cdn.example/film.mp4', mediaProxied: false, casting: null, castStarting: false,
    req: { type: 'movie', key: 'movie:1', name: 'Film' }, cur: { season: null, episode: null }, meta: { title: 'Film', poster: '/p.jpg', backdrop: '/b.jpg' },
    episodes: new Map(), watchedMarked: false, watch: { reset: vi.fn() },
    ...over,
  } as unknown as PlayerSession;
}
const eng = (p: PlayerSession) => p.engine as unknown as { play: ReturnType<typeof vi.fn>; pause: ReturnType<typeof vi.fn>; seek: ReturnType<typeof vi.fn> };

beforeEach(() => {
  vi.clearAllMocks();
  cast.onState = null;
  cast.onEnd = null;
  party.active = false;
  cast.start.mockImplementation(async () => 'Salon');
  S.ui = ui as unknown as PlayerUI;
  S.P = null;
});

describe('Chromecast', () => {
  it('montre le bouton quand un appareil est visible et que le moteur web lit une source', async () => {
    const p = session();
    S.P = p;
    castSourceChanged(p);
    expect(ui.setCastAvailable).toHaveBeenLastCalledWith(false);
    await vi.waitFor(() => expect(cast.avail).not.toBeNull());
    cast.avail!(true);
    expect(ui.setCastAvailable).toHaveBeenLastCalledWith(true);
    castSourceChanged(session({ engine: { kind: 'mpv' } }));
    expect(ui.setCastAvailable).toHaveBeenLastCalledWith(false);
  });

  it('envoie la source à la position de lecture, suit le téléviseur puis reprend ici', async () => {
    const p = session();
    S.P = p;
    castAction('cast');
    await vi.waitFor(() => expect(cast.onState).not.toBeNull());
    expect(cast.start).toHaveBeenCalledWith(expect.objectContaining({ url: 'https://cdn.example/film.mp4', startAt: 42, title: 'Film' }));
    expect(eng(p).pause).toHaveBeenCalled();
    expect(isCasting()).toBe(true);
    expect(ui.setCasting).toHaveBeenLastCalledWith(expect.objectContaining({ time: 42, duration: 0, paused: false }));
    cast.onState!({ time: 590, duration: 600, paused: false });
    expect(tick.markWatched).toHaveBeenCalled();
    castAction('cast-toggle');
    expect(cast.toggle).toHaveBeenCalled();
    castSeekBy(30);
    expect(cast.seek).toHaveBeenCalledWith(600);
    castSeekBy(-10);
    expect(cast.seek).toHaveBeenLastCalledWith(580);
    castAction('cast-here');
    expect(cast.unfollow).toHaveBeenCalled();
    expect(cast.stop).toHaveBeenCalled();
    expect(eng(p).seek).toHaveBeenCalledWith(590);
    expect(eng(p).play).toHaveBeenCalled();
    expect(ui.setCasting).toHaveBeenLastCalledWith(null);
    expect(isCasting()).toBe(false);
  });

  it('fin sur le téléviseur : pause ici et message ; « Caster » pendant la diffusion revient ici', async () => {
    const p = session();
    S.P = p;
    castAction('cast');
    await vi.waitFor(() => expect(cast.onEnd).not.toBeNull());
    cast.onEnd!(true);
    expect(ui.toast).toHaveBeenCalledWith(expect.stringContaining('Salon'), 5000);
    expect(isCasting()).toBe(false);
    castAction('cast');
    await vi.waitFor(() => expect(isCasting()).toBe(true));
    castAction('cast');
    expect(isCasting()).toBe(false);
    endCasting(null, 'close');
  });

  it('refus : salon en cours, source non envoyable, fenêtre fermée ou téléviseur qui ne lit pas', async () => {
    S.P = session();
    party.active = true;
    castAction('cast');
    expect(ui.toast).toHaveBeenCalledWith(expect.stringContaining('salon'), 4000);
    party.active = false;
    S.P = session({ mediaUrl: 'blob:x' });
    castAction('cast');
    expect(ui.toast).toHaveBeenLastCalledWith(expect.any(String), 6000);
    const p = session();
    S.P = p;
    cast.start.mockImplementationOnce(async () => { throw Object.assign(new Error('x'), { code: 'cancel' }); });
    castAction('cast');
    await vi.waitFor(() => expect(eng(p).play).toHaveBeenCalled());
    ui.toast.mockClear();
    cast.start.mockImplementationOnce(async () => { throw Object.assign(new Error('x'), { code: 'load_failed' }); });
    castAction('cast');
    await vi.waitFor(() => expect(ui.toast).toHaveBeenCalledWith(expect.stringContaining('ne lit pas'), 6000));
    castAction('cast-here');
    castSeekBy(5);
    expect(cast.seek).not.toHaveBeenCalled();
  });

  it('lecteur fermé pendant le choix de l’appareil : la diffusion est arrêtée', async () => {
    const p = session();
    S.P = p;
    let release: (v: string) => void = () => undefined;
    cast.start.mockImplementationOnce(() => new Promise<string>((r) => { release = r; }));
    castAction('cast');
    await flush();
    S.P = null;
    release('Salon');
    await vi.waitFor(() => expect(cast.stop).toHaveBeenCalled());
    castAction('cast');
  });
});
