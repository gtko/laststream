// Menu d'un épisode à la télécommande : reprise du début, « Précédemment », actions de saison et de série, note.
import { afterEach, describe, expect, it, vi } from 'vitest';

const openSources = vi.fn();
const openPreviously = vi.fn(async () => true);
const rateFromMenu = vi.fn();
vi.mock('../src/ui/sources-ui', () => ({ openSources }));
vi.mock('../src/ui/previously', () => ({ openPreviously }));
vi.mock('../src/ui/rate', () => ({ rateFromMenu }));

const { LocalUserStore, setUserStore } = await import('../src/data/userStore');
const { tvEpisodeExtras } = await import('../src/ui/episodeTvItems');

const model = { key: 'tv:9', id: 9, name: 'Dark', backdropPath: '/b.jpg' };
const target = (season: number, episode: number) => ({ el: document.createElement('li'), season, episode, model });
const ids = (items: { id: string }[]) => items.map((i) => i.id);

afterEach(() => {
  document.body.replaceChildren();
  vi.clearAllMocks();
  vi.restoreAllMocks();
});

describe('menu d’un épisode en TV', () => {
  it('premier épisode jamais lancé : seulement la note (ni reprise, ni Précédemment, ni en-tête)', () => {
    setUserStore(new LocalUserStore());
    const items = tvEpisodeExtras(target(1, 1));
    expect(ids(items)).toEqual(['rate']);
    items[0]!.run();
    expect(rateFromMenu).toHaveBeenCalledWith('tv:9');
  });

  it('épisode entamé : « Reprendre du début » remet à zéro puis lance ; « Précédemment » lance après le résumé', async () => {
    const store = new LocalUserStore();
    const entry = { key: 'tv:9', type: 'tv' as const, id: 9, title: 'Dark', poster: '', season: 2, episode: 3, position: 600, duration: 3000, updatedAt: 0 };
    vi.spyOn(store, 'getProgress').mockReturnValue(entry);
    vi.spyOn(store, 'isWatched').mockReturnValue(false);
    const set = vi.spyOn(store, 'setProgress').mockImplementation(() => undefined);
    setUserStore(store);
    const items = tvEpisodeExtras(target(2, 3));
    expect(ids(items)).toEqual(['restart', 'previously', 'rate']);
    items[0]!.run();
    expect(set).toHaveBeenCalledWith(expect.objectContaining({ position: 0, season: 2, episode: 3 }));
    expect(openSources).toHaveBeenCalledWith(expect.objectContaining({ season: 2, episode: 3, key: 'tv:9' }), expect.any(Element));
    openSources.mockClear();
    await items[1]!.run();
    expect(openPreviously).toHaveBeenCalledWith(expect.objectContaining({ s: 2, e: 3, gate: true, backdrop: '/b.jpg' }));
    expect(openSources).toHaveBeenCalledTimes(1);
    openPreviously.mockResolvedValueOnce(false);
    openSources.mockClear();
    await items[1]!.run();
    expect(openSources).not.toHaveBeenCalled();
  });

  it('épisode vu ou à peine commencé : pas de reprise', () => {
    const store = new LocalUserStore();
    vi.spyOn(store, 'getProgress').mockReturnValue({ key: 'tv:9', type: 'tv', id: 9, title: '', poster: '', position: 10, duration: 3000, updatedAt: 0 });
    setUserStore(store);
    expect(ids(tvEpisodeExtras(target(1, 1)))).toEqual(['rate']);
  });

  it('actions de l’en-tête (masquées en TV) reprises dans le menu, seulement si elles sont là', () => {
    setUserStore(new LocalUserStore());
    const detail = document.createElement('div');
    detail.id = 'detail';
    detail.innerHTML = '<button data-dl-season hidden></button><button data-season-watch></button><button data-series-watch="1"></button>';
    document.body.append(detail);
    const clicks: string[] = [];
    detail.addEventListener('click', (e) => clicks.push((e.target as HTMLElement).outerHTML.slice(8, 30)));
    let items = tvEpisodeExtras(target(1, 1));
    expect(ids(items)).toEqual(['season-seen', 'series-seen', 'rate']); // téléchargement de saison masqué : absent
    detail.querySelector<HTMLElement>('[data-dl-season]')!.hidden = false;
    items = tvEpisodeExtras(target(1, 1));
    expect(ids(items)).toEqual(['dl-season', 'season-seen', 'series-seen', 'rate']);
    items.slice(0, 3).forEach((i) => i.run());
    expect(clicks).toHaveLength(3);
  });
});
