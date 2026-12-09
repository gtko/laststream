// « Qui est à l'écran ? » côté session : image en pause du lecteur natif Android (acteurs, dessin animé), casting élargi d'une
// série avec noms latins, et ouverture du calque à la main avec ses actions (apprentissage, à regarder plus tard, casting, IA).
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PlayerSession } from '../src/player/sessionTypes';

const h = vi.hoisted(() => ({
  handlers: null as null | Record<string, (...a: unknown[]) => unknown>,
  learnChar: vi.fn(),
  toggleLater: vi.fn(),
  whoAi: vi.fn(async (_b: Record<string, unknown>) => ({ ok: true, actor: { profilePath: '/p.jpg' } })),
  match: { box: { x: 10, y: 20, width: 30, height: 40 }, person: { id: 2, name: 'Vidyut', role: 'Héros' }, likely: true, candidates: [{ likeness: 81 }] },
}));
const TMDB: Record<string, unknown> = {
  'tv/7/season/1/episode/2/credits': { cast: [{ id: 2, name: 'विद्युत जामवाल', character: 'Héros', profile_path: '/a.jpg' }], guest_stars: [{ id: 4, name: 'Invité', character: 'Passant', profile_path: '/d.jpg' }] },
  'tv/7/aggregate_credits': { cast: [{ id: 3, name: 'B', roles: [{ character: 'Ami' }], total_episode_count: 5, profile_path: '/b.jpg' }, { id: 5, name: 'C', total_episode_count: 9, profile_path: '/c.jpg' }] },
  'person/2': { also_known_as: ['', 'विद्युत', 'Vidyut Jammwal'] },
};

vi.mock('../src/data/lt', async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  tmdb: vi.fn(async (path: string) => TMDB[path] ?? { profiles: [], results: [] }),
  whoAi: h.whoAi,
}));
vi.mock('../src/ui/ficheModel.js', () => ({ fetchFull: vi.fn() }));
vi.mock('../src/ui/device.js', () => ({ isTvDevice: () => false }));
vi.mock('../src/player/sessionClose', () => ({ closePlayer: vi.fn() }));
vi.mock('../src/player/sessionUi', () => ({ minimizePlayer: vi.fn() }));
vi.mock('../src/ui/catalog.js', () => ({ register: (x: unknown) => x, toItem: (x: unknown) => x }));
vi.mock('../src/ui/library.js', () => ({ inLater: () => false, toggleLaterToast: h.toggleLater }));
vi.mock('../src/faces/recognize', () => ({ frameFromJpeg: async () => ({ width: 100, height: 200 }), learn: vi.fn() }));
vi.mock('../src/faces/identify', () => ({ identify: async () => ({ found: [{}], matches: [h.match] }) }));
vi.mock('../src/faces/characters', () => ({ learnChar: h.learnChar }));
vi.mock('../src/player/whoChars', () => ({ identifyCharsFor: async () => ({ matches: [h.match, { ...h.match, person: null }] }) }));
vi.mock('../src/player/whoView', () => ({
  openWho: (_root: unknown, _source: unknown, _cast: unknown, handlers: Record<string, (...a: unknown[]) => unknown>) => { h.handlers = handlers; return { open: true, close: vi.fn(), key: () => false }; },
  videoSource: () => ({}),
}));
vi.mock('../src/player/whoWorks', () => ({ worksOf: async () => [], workRaw: (w: unknown) => w }));

const { S } = await import('../src/player/sessionState');
const who = await import('../src/player/sessionWho');

const CAST = [{ id: 1, name: 'A', role: 'R', photo: 'https://img/a.jpg' }];
const nativeEngine = () => ({ kind: 'native', whoResult: vi.fn() });
const session = (extra: Record<string, unknown>) => {
  S.P = { req: { type: 'tv', id: 7, key: 'tv:7', name: 'Série' }, cur: { season: 1, episode: 2 }, model: { cast: CAST }, ...extra } as unknown as PlayerSession;
  return S.P;
};

beforeEach(() => { h.handlers = null; S.who = null; });

describe('lecteur natif Android : image en pause', () => {
  it('acteurs : casting élargi de l’épisode et de la série, nom latin, visages en fractions de l’image', async () => {
    const engine = nativeEngine();
    const p = session({ engine });
    await who.onNativeWhoFrame(engine as never, { id: '4', jpeg: 'AAAA' });
    expect(engine.whoResult).toHaveBeenCalledTimes(1);
    const r = engine.whoResult.mock.calls[0]![0];
    expect(r.id).toBe(4);
    expect(r.faces[0]).toMatchObject({ x: 0.1, y: 0.1, w: 0.3, h: 0.2, personId: '2' });
    expect(r.faces[0].name).toContain('81 %');
    expect(r.message).toContain('1 acteur reconnu');
    const cast = await p.whoWide!.list;
    expect(cast.map((c) => c.id)).toEqual([2, 4, 1, 5, 3]);
    expect(cast[0]!.name).toBe('Vidyut Jammwal');
  });

  it('dessin animé : les têtes sont comparées aux personnages, jamais aux doubleurs', async () => {
    const engine = nativeEngine();
    session({ engine, model: { genreIds: [16], cast: CAST } });
    await who.onNativeWhoFrame(engine as never, { id: 1, jpeg: 'AAAA' });
    const r = engine.whoResult.mock.calls[0]![0];
    expect(r.faces).toHaveLength(1);
    expect(r.message).toContain('1 personnage reconnu');
  });

  it('image d’un autre moteur ou sans image : ignorée', async () => {
    const engine = nativeEngine();
    session({ engine: nativeEngine() });
    await who.onNativeWhoFrame(engine as never, { id: 1, jpeg: 'AAAA' });
    await who.onNativeWhoFrame(engine as never, null);
    expect(engine.whoResult).not.toHaveBeenCalled();
  });
});

describe('calque ouvert à la main', () => {
  it('met en pause, ouvre le calque et branche ses actions', async () => {
    const pause = vi.fn();
    const engine = { kind: 'html', state: () => ({ paused: false, time: 12 }), pause };
    const openPanel = vi.fn();
    S.ui = { root: document.createElement('div'), video: document.createElement('video'), closePanel: vi.fn(), openPanel } as never;
    session({ engine, req: { type: 'movie', id: 9, key: 'movie:9', name: 'Film' }, cur: null });
    await who.toggleWho();
    expect(pause).toHaveBeenCalled();
    expect(who.isWhoOpen()).toBe(true);
    const handlers = h.handlers!;
    handlers.learn!({ id: 1, charKey: 'groot' }, []);
    await vi.waitFor(() => expect(h.learnChar).toHaveBeenCalledWith('groot', []));
    (handlers.later as unknown as { toggle(w: unknown): void }).toggle({ id: 3, type: 'movie' });
    expect(h.toggleLater).toHaveBeenCalled();
    handlers.cast!();
    expect(openPanel).toHaveBeenCalledWith('info');
    const a = await handlers.askAi!({ image: 'data:' }) as { actor: { photo: string } };
    expect(a.actor.photo).toContain('/p.jpg');
    expect(h.whoAi.mock.calls[0]![0]).toMatchObject({ tmdbId: 9, type: 'movie', time: 12, cast: [{ id: 1, name: 'A', role: 'R' }] });
    await who.toggleWho(); // deuxième appui : fermeture
    expect(who.isWhoOpen()).toBe(false);
  });
});
