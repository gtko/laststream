// Ouverture de la session : reprise proposée puis choisie, saisons (canoniques ou TMDB), épisodes chargés et dévoilés, fillers.
import { beforeEach, describe, expect, it, vi } from 'vitest';

const playView = vi.fn();
const api = vi.fn();
const tmdb = vi.fn();
const getProgress = vi.fn();
vi.mock('../src/data/lt', () => ({ api: (...a: unknown[]) => api(...a), tmdb: (...a: unknown[]) => tmdb(...a), skipSegments: vi.fn() }));
vi.mock('../src/data/userStore', () => ({ userStore: { getProgress: (...a: unknown[]) => getProgress(...a) } }));
vi.mock('../src/player/sessionPlay', () => ({ playView }));
vi.mock('../src/player/sessionNative', () => ({ syncNative: vi.fn() }));
vi.mock('../src/player/sessionSocial', () => ({ presenceMediaOf: vi.fn(), startNotes: vi.fn(), startSocialPlayback: vi.fn() }));
vi.mock('../src/player/sessionActions', () => ({ markAllowed: () => false, streamEpisode: () => ({}) }));
vi.mock('../src/player/sessionClose', () => ({ teardown: vi.fn() }));
vi.mock('../src/player/sessionTick', () => ({ memoryWatch: { reset: vi.fn() }, stopTicks: vi.fn(), syncTicks: vi.fn() }));
vi.mock('../src/player/sessionUi', () => ({ ensureUI: vi.fn(), resetMini: vi.fn() }));

const { chooseResume, continueWith, ensureEpisodes } = await import('../src/player/sessionOpen');
const { S } = await import('../src/player/sessionState');
import type { PlayerSession } from '../src/player/sessionTypes';
import type { SourceView } from '../src/sources/info';

const VIEW = { index: 0 } as unknown as SourceView;
let fakeUi: Record<string, ReturnType<typeof vi.fn> | HTMLElement>;

function session(extra: Record<string, unknown> = {}): PlayerSession {
  const p = {
    req: { type: 'tv', id: '42', key: 'tv:42', season: 1, episode: 2 }, cur: { season: 1, episode: 2 }, view: null, seasons: [], episodes: new Map(),
    meta: { title: 'Série', logo: '', overview: '', poster: '', backdrop: '' }, addon: null, model: null, notice: '', seekStart: null, resumeTimer: null, ...extra,
  } as unknown as PlayerSession;
  S.P = p;
  fakeUi = {
    root: document.createElement('div'), setLoading: vi.fn(), setResume: vi.fn(), refreshPanel: vi.fn(), setHeading: vi.fn(), revealEpisode: vi.fn(), setPauseScreen: vi.fn(), setLoadContext: vi.fn(),
  };
  (S as { ui: unknown }).ui = fakeUi;
  return p;
}

beforeEach(() => {
  vi.useRealTimers();
  playView.mockClear(); api.mockReset(); tmdb.mockReset(); getProgress.mockReset();
});

describe('reprise', () => {
  it('progression enregistrée : la reprise est proposée, puis « Reprendre » lit depuis la position', () => {
    vi.useFakeTimers();
    getProgress.mockReturnValue({ position: 600, duration: 3000 });
    const p = session();
    continueWith(VIEW, { notice: 'note' });
    expect(p.view).toBe(VIEW);
    expect(p.notice).toBe('note');
    expect(fakeUi.setResume).toHaveBeenCalledWith(600);
    expect(playView).not.toHaveBeenCalled();
    chooseResume(true);
    expect(fakeUi.setResume).toHaveBeenLastCalledWith(null);
    expect(playView).toHaveBeenCalledWith(VIEW, 600);
    expect(p.resumeTimer).toBeNull();
  });

  it('sans réponse, la reprise part seule au bout de 12 s', () => {
    vi.useFakeTimers();
    getProgress.mockReturnValue({ position: 600, duration: 3000 });
    session();
    continueWith(VIEW);
    vi.advanceTimersByTime(12_000);
    expect(playView).toHaveBeenCalledWith(VIEW, 600);
  });
});

describe('épisodes', () => {
  it('saisons TMDB puis épisodes de la saison, dévoilés dans le panneau', async () => {
    api.mockRejectedValue(new Error('pas de liste canonique'));
    tmdb.mockImplementation(async (path: string) => (path === 'tv/42'
      ? { seasons: [{ season_number: 0, episode_count: 3 }, { season_number: 1, episode_count: 2 }, { season_number: 2 }] }
      : { episodes: [{ episode_number: 1, name: 'Un', air_date: '2020-01-01', runtime: 40 }, { episode_number: 2, air_date: '2020-01-08' }] }));
    const p = session();
    await ensureEpisodes(1, true);
    expect(p.seasons).toEqual([{ season: 1, count: 2 }]);
    expect(p.episodes.get(1)!.map((e) => e.episode)).toEqual([1, 2]);
    expect(p.episodes.get(1)![0]!.name).toBe('Un');
    expect(p.episodesLoading).toBe(false);
    expect(fakeUi.refreshPanel).toHaveBeenCalled();
    expect(fakeUi.revealEpisode).toHaveBeenCalledWith(2);
    expect(fakeUi.setPauseScreen).toHaveBeenCalled();
  });

  it('liste canonique : saisons et épisodes du serveur, fillers en arrière-plan', async () => {
    api.mockImplementation(async (path: string) => (path.endsWith('/episodes')
      ? { seasons: [{ season: 1, count: 1 }], episodes: [{ season: 1, episode: 1, name: 'Pilote', airDate: '2020-01-01' }] }
      : { fillers: [] }));
    const p = session();
    await ensureEpisodes(1);
    expect(p.canonical).toBe(true);
    expect(p.episodes.get(1)![0]!.name).toBe('Pilote');
    await vi.waitFor(() => expect(api).toHaveBeenCalledWith('series/42/fillers', expect.anything()));
    await vi.waitFor(() => expect((fakeUi.refreshPanel as ReturnType<typeof vi.fn>).mock.calls.length).toBeGreaterThan(1));
  });

  it('saison introuvable : erreur notée, nouvel essai à la réouverture', async () => {
    api.mockRejectedValue(new Error('x'));
    tmdb.mockImplementation(async (path: string) => { if (path === 'tv/42') return { seasons: [{ season_number: 1, episode_count: 2 }] }; throw new Error('404'); });
    const p = session();
    await ensureEpisodes(1);
    expect(p.episodesError).toBe(true);
    expect(p.episodes.has(1)).toBe(false);
  });
});
