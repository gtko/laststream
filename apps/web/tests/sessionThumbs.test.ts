/* Miniatures au survol de la barre : images ffmpeg de lastAddon (mpv) et lecture par plages chez l'hébergeur débridé. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { FeedDeps } from '../src/player/thumbfeed';

const feeds: FeedDeps[] = [];
const requested = vi.fn((_t: number, _d: number): string | null => 'blob:img');
vi.mock('../src/player/thumbfeed', () => ({
  serverHasThumbs: () => true,
  ThumbFeed: class {
    targetIndex = 0;
    constructor(deps: FeedDeps) { feeds.push(deps); }
    request(t: number, d: number) { return requested(t, d); }
    cancel = vi.fn();
  },
}));
vi.mock('../src/data/config', async (orig) => ({ ...(await orig<typeof import('../src/data/config')>()), ltUrl: (p: string) => 'https://lt.example/' + p }));
vi.mock('../src/data/lt', () => ({ postLt: vi.fn(async () => ({ key: 'k1' })), ltHealth: vi.fn(async () => ({})) }));
const local = { register: vi.fn(async () => 'rk'), imageUrl: vi.fn(() => 'blob:r'), fetchFn: vi.fn(async () => new Response('x')) };
vi.mock('../src/thumbs', () => ({
  makeLocalFeed: vi.fn(() => local),
  webCodecsAvailable: () => true,
  IdbThumbStore: class {},
  stableSourceId: () => 'src-1',
}));

vi.mock('../src/player/thumbs', async (orig) => ({ ...(await orig<typeof import('../src/player/thumbs')>()), thumbsAllowed: () => true }));

const { S } = await import('../src/player/sessionState');
const { addonThumb, cancelAddonThumb, rangeThumb, refreshAddonThumbs } = await import('../src/player/sessionThumbs');
import type { PlayerSession, PlayerUI } from '../src/player/sessionTypes';

const img = document.createElement('img');
function session(url: string): PlayerSession {
  return {
    view: { index: 0, stream: { infoHash: 'h', fileIdx: 0 } }, mediaUrl: url, mediaUp: true, choice: { engine: 'mpv' },
    engine: { state: () => ({ duration: 1200, time: 30, buffering: false }) },
  } as unknown as PlayerSession;
}

beforeEach(() => {
  S.ui = { thumbImg: img, refreshPanel: vi.fn() } as unknown as PlayerUI;
  img.hidden = true;
});

describe('miniatures de lastAddon (mpv)', () => {
  it('enregistre la source, construit les adresses et affiche l’image prête', async () => {
    refreshAddonThumbs();
    await vi.waitFor(() => expect(S.ui!.refreshPanel).toHaveBeenCalled());
    S.P = session('https://cdn.example/film.mkv');
    S.feed = null;
    addonThumb(100);
    expect(requested).toHaveBeenLastCalledWith(100, 1200);
    expect(img.src).toBe('blob:img');
    expect(img.hidden).toBe(false);
    const deps = feeds.at(-1) as FeedDeps;
    await expect(deps.register(new AbortController().signal)).resolves.toBe('k1');
    expect(deps.imageUrl('k1', 3)).toContain('thumbs/k1/3.webp');
    requested.mockReturnValueOnce(null);
    addonThumb(200);
    expect(img.hidden).toBe(true);
    cancelAddonThumb();
    expect(img.hidden).toBe(true);
  });

  it('lecteur sans source : rien à montrer', () => {
    S.P = null;
    addonThumb(10);
    rangeThumb(10);
    expect(img.hidden).toBe(true);
  });
});

describe('miniatures par plages (hébergeur débridé)', () => {
  it('ouvre la source chez l’hébergeur et passe par le flux local', async () => {
    S.P = session('https://abcd.debrid.it/dl/xyz/film.mkv');
    S.rangeFeed = null;
    rangeThumb(50);
    expect(img.src).toBe('blob:img');
    const deps = feeds.at(-1) as FeedDeps;
    await expect(deps.register(new AbortController().signal)).resolves.toBe('rk');
    expect(deps.imageUrl('rk', 1)).toBe('blob:r');
    await deps.fetchFn('blob:r', { signal: new AbortController().signal });
    expect(local.fetchFn).toHaveBeenCalled();
    requested.mockReturnValueOnce(null);
    rangeThumb(60);
    expect(img.hidden).toBe(true);
  });
});
