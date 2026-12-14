import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PlayerSession } from '../src/player/sessionTypes';

const fetchFull = vi.fn();
vi.mock('../src/ui/ficheModel', () => ({ fetchFull: (...a: unknown[]) => fetchFull(...a) }));
vi.mock('../src/data/lt', async (orig) => ({ ...(await orig<Record<string, unknown>>()), tmdb: vi.fn(async () => ({ profiles: [], results: [] })) }));
vi.mock('../src/ui/device', () => ({ isTvDevice: () => false }));
vi.mock('../src/player/sessionClose', () => ({ closePlayer: vi.fn() }));
vi.mock('../src/player/sessionUi', () => ({ minimizePlayer: vi.fn() }));
vi.mock('../src/ui/catalog', () => ({ register: (x: unknown) => x, toItem: (x: unknown) => x }));
vi.mock('../src/ui/library', () => ({ inLater: () => false, toggleLaterToast: vi.fn() }));
vi.mock('../src/player/shell', async (orig) => ({ ...(await orig<Record<string, unknown>>()), shellHasFrames: () => true }));

const { S } = await import('../src/player/sessionState');
const who = await import('../src/player/sessionWho');

const CAST = [{ id: 1, name: 'A', role: 'R', photo: 'https://img/a.jpg' }];
const flush = () => new Promise((r) => setTimeout(r, 0));

describe('ensureWhoCast', () => {
  beforeEach(() => { fetchFull.mockReset(); });

  it('charge le casting quand la lecture démarre sans fiche, puis affiche le bouton', async () => {
    const setWhoAvailable = vi.fn();
    const p = { req: { type: 'movie', id: 42 }, model: null, engine: { kind: 'html' } } as unknown as PlayerSession;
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
    const p = { req: { type: 'tv', id: 7 }, model: null, engine: { kind: 'native', setWho } } as unknown as PlayerSession;
    Object.assign(S, { P: p, ui: { setWhoAvailable: vi.fn() } });
    fetchFull.mockResolvedValue({ cast: CAST });
    who.ensureWhoCast(p);
    await flush();
    expect(setWho).toHaveBeenCalledWith(true);
  });

  it('ne recharge rien si la fiche a déjà un casting, ni pour un titre d’addon', () => {
    who.ensureWhoCast({ req: { type: 'movie', id: 1 }, model: { cast: CAST } } as never);
    who.ensureWhoCast({ req: { type: 'movie', id: 1 }, addon: { id: 'x' } } as never);
    expect(fetchFull).not.toHaveBeenCalled();
  });
});

describe('appareil modeste (box Android TV de 2 Go)', () => {
  it('rien ne se prépare pendant la lecture et l’analyse à la pause attend le bouton', async () => {
    const prepare = vi.fn(async () => {});
    vi.doMock('../src/faces/recognize', () => ({ prepare, warm: vi.fn(async () => {}) }));
    document.documentElement.dataset.tvLite = '1';
    try {
      localStorage.removeItem('laststream.player.whoAuto');
      expect(who.whoAutoEnabled()).toBe(false);
      vi.useFakeTimers();
      const engine = { kind: 'html', state: () => ({ paused: false, time: 10 }) };
      const p = { req: { type: 'movie', id: 8 }, model: { cast: CAST }, engine } as unknown as PlayerSession;
      Object.assign(S, { P: p });
      who.whoOnState(engine as never);
      await vi.advanceTimersByTimeAsync(9000);
      vi.useRealTimers();
      expect(prepare).not.toHaveBeenCalled();
      expect((p as unknown as { whoPreload?: unknown }).whoPreload).toBeFalsy();
    } finally {
      delete document.documentElement.dataset.tvLite;
      vi.useRealTimers();
    }
    expect(who.whoAutoEnabled()).toBe(true);
  });
});

describe('préchargement des modèles pendant la lecture', () => {
  it('lecture en cours : les modèles se chargent une fois, quelques secondes après', async () => {
    const prepare = vi.fn(async () => {});
    const warm = vi.fn(async (_cast: unknown[], _alive: () => boolean) => {});
    vi.doMock('../src/faces/recognize', () => ({ prepare, warm }));
    vi.useFakeTimers();
    const engine = { kind: 'html', state: () => ({ paused: false, time: 10 }) };
    const p = { req: { type: 'movie', id: 7 }, model: { cast: CAST }, engine } as unknown as PlayerSession;
    Object.assign(S, { P: p });
    who.whoOnState(engine as never);
    who.whoOnState(engine as never);
    expect(prepare).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(8000);
    vi.useRealTimers();
    // Import dynamique du moteur : sa durée dépend de la machine (lent en CI), on attend qu'il ait servi.
    await vi.waitFor(() => expect(prepare).toHaveBeenCalled(), { timeout: 5000 });
    await flush();
    expect(prepare).toHaveBeenCalledTimes(1);
    // Tout le casting, puis les premiers rôles avec leurs autres images (portraits, images du titre) : prêts pour la pause.
    await vi.waitFor(() => expect(warm).toHaveBeenCalledTimes(2), { timeout: 5000 });
    expect(warm.mock.calls[0]![0]).toEqual(CAST);
    expect(warm.mock.calls[1]![0]).toEqual([expect.objectContaining({ id: 1, photos: expect.any(Array), stills: expect.any(Array) })]);
    Object.assign(S, { P: null });
  });
});

describe('saut dans la barre pendant la pause', () => {
  const opened: { close: ReturnType<typeof vi.fn> }[] = [];
  /** Image sans visage : le calque ouvert automatiquement se referme aussitôt, sans rien montrer. */
  const noFace = { on: false };
  const setup = (kind: string) => {
    vi.doMock('../src/player/whoView', () => ({
      openWho: vi.fn((_r: unknown, _s: unknown, _c: unknown, h: { closed(byUser: boolean): void }) => {
        const v = { open: true, close: vi.fn(() => { v.open = false; }), key: () => false };
        opened.push(v);
        if (noFace.on) { v.open = false; h.closed(false); }
        return v;
      }),
      videoSource: vi.fn(() => ({})),
    }));
    opened.length = 0;
    const listeners: (() => void)[] = [];
    const st = { paused: true, time: 10 };
    const engine = { kind, state: () => st, on: (_: string, fn: () => void) => listeners.push(fn), pause: vi.fn() };
    const p = { req: { type: 'movie', id: 9 }, model: { cast: CAST }, engine, startedAt: 1, whoPreload: 1 } as unknown as PlayerSession;
    Object.assign(S, { P: p, ui: { root: document.createElement('div'), video: document.createElement('video'), panel: null }, who: null });
    const emit = () => { who.whoOnState(engine as never); listeners.forEach((fn) => fn()); };
    return { st, emit };
  };
  /**
   * Laisse passer le délai, puis les imports dynamiques de l'ouverture (hors minuteurs simulés). Leur durée dépend de la
   * machine (lente en CI) : quand on attend des ouvertures, on attend qu'elles arrivent plutôt qu'un nombre fixe de tours.
   */
  const after = async (ms: number, expected?: number) => {
    await vi.advanceTimersByTimeAsync(ms);
    vi.useRealTimers();
    if (expected === undefined) for (let i = 0; i < 20; i++) await flush();
    else await vi.waitFor(() => expect(opened).toHaveLength(expected), { timeout: 5000 });
    vi.useFakeTimers();
  };

  it('l’analyse attend que la position se pose, puis repart sur la nouvelle image', async () => {
    vi.useFakeTimers();
    const { st, emit } = setup('html');
    emit();
    // Moins que le délai de pause (300 ms) : la barre est glissée avant que l'analyse parte.
    await vi.advanceTimersByTimeAsync(200);
    st.time = 50; // barre glissée
    emit();
    await vi.advanceTimersByTimeAsync(200);
    expect(opened).toHaveLength(0); // pas d'analyse au milieu du geste
    await after(600, 1);
    expect(opened).toHaveLength(1);
    vi.useRealTimers();
    Object.assign(S, { P: null, who: null });
  });

  it('mpv : le premier saut referme le calque, puis une nouvelle analyse part', async () => {
    vi.useFakeTimers();
    const { st, emit } = setup('mpv');
    emit();
    await after(1100, 1);
    st.time = 200;
    emit();
    expect(opened[0]!.close).toHaveBeenCalled();
    await after(1100, 2);
    vi.useRealTimers();
    Object.assign(S, { P: null, who: null });
  });

  it('image sans visage : le calque refermé seul ne se rouvre pas en boucle à chaque évènement du lecteur', async () => {
    vi.useFakeTimers();
    noFace.on = true;
    const { emit } = setup('html');
    emit();
    await after(1100, 1);
    for (let i = 0; i < 3; i++) { emit(); await after(1100); }
    expect(opened).toHaveLength(1);
    noFace.on = false;
    vi.useRealTimers();
    Object.assign(S, { P: null, who: null });
  });
});

describe('isAnimated (LAST-1719)', () => {
  it('genre Animation de la fiche, ou genres retenus au chargement du casting', () => {
    expect(who.isAnimated({ model: { genreIds: [10765, 16], cast: [] } } as never)).toBe(true);
    expect(who.isAnimated({ model: null, whoGenres: [16] } as never)).toBe(true);
    expect(who.isAnimated({ model: { genreIds: [28, 878], cast: CAST } } as never)).toBe(false);
    // Tears of Steel : rangé en Animation par TMDB, mais tourné avec de vrais acteurs (film libre de la démo).
    expect(who.isAnimated({ req: { type: 'movie', id: 133701 }, model: { genreIds: [878, 16], cast: CAST } } as never)).toBe(false);
    expect(who.isAnimated({ req: { type: 'tv', id: 133701 }, model: { genreIds: [16], cast: [] } } as never)).toBe(true);
  });

  it('genre inconnu : casting fait surtout de voix', () => {
    const voices = ['Aang (voice)', 'Katara (voix)', 'Sokka (voice)', 'Toph'].map((role, i) => ({ id: i, name: 'N' + i, role, photo: 'x' }));
    expect(who.isAnimated({ model: { cast: voices } } as never)).toBe(true);
    expect(who.isAnimated({ model: { cast: [...CAST, ...CAST, { id: 3, name: 'C', role: 'Narrateur (voice)', photo: 'x' }] } } as never)).toBe(false);
  });

  it('dessin animé : le bouton reste offert, sans analyse automatique ni préparation des modèles', () => {
    const p = { req: { type: 'tv', id: 246 }, model: { genreIds: [16], cast: CAST }, engine: { kind: 'html' } } as unknown as PlayerSession;
    expect(who.whoAvailable(p)).toBe(true);
  });
});
