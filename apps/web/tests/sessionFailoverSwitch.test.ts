// Bascule de source (salon), course au démarrage et retour au streaming depuis un fichier téléchargé, avec un `S.P` simulé.
import { beforeEach, describe, expect, it, vi } from 'vitest';

const playView = vi.fn();
const searchAndPlay = vi.fn(() => Promise.resolve());
const releaseLocal = vi.fn();
vi.mock('../src/player/sessionPlay.js', () => ({ playView, releaseLocal, avUsable: () => false }));
vi.mock('../src/player/sessionUi.js', () => ({ expandPlayer: vi.fn() }));
vi.mock('../src/player/session.js', () => ({ searchAndPlay, searchInstead: vi.fn() }));
vi.mock('../src/player/sessionOpen.js', () => ({ loaderExtra: () => '' }));
vi.mock('../src/sources/load', () => ({ requestKey: () => 'req', webCompatContext: () => ({}) }));
vi.mock('../src/sources/webCompat', () => ({ failoverCandidates: (pool: unknown[]) => pool }));

const { nextCandidate, streamInstead, switchToView } = await import('../src/player/sessionFailover');
const { S } = await import('../src/player/sessionState');
import type { PlayerSession } from '../src/player/sessionTypes';
import type { SourceView } from '../src/sources/info';

const view = (index: number, hash: string) => ({ index, playable: true, hasFrench: true, quality: '1080p', sourceType: 'torrent', langs: [], stream: { infoHash: hash } }) as unknown as SourceView;
const X = view(0, 'aaa');
const Y = view(1, 'bbb');

interface FakeUi { toast: ReturnType<typeof vi.fn>; setLoading: ReturnType<typeof vi.fn>; setError: ReturnType<typeof vi.fn>; root: HTMLElement }
let fakeUi: FakeUi;

function session(extra: Record<string, unknown> = {}) {
  const engine = { kind: 'html', state: () => ({ time: 42 }), pause: vi.fn(), destroy: vi.fn() };
  const p = { view: X, engine, attempts: 2, tried: new Set([0]), ranked: [X, Y], views: [X, Y], req: { key: 'movie:1' }, cur: { season: null, episode: null }, meta: { title: 'Film' }, ...extra };
  (S as { P: unknown }).P = p;
  fakeUi = { toast: vi.fn(), setLoading: vi.fn(), setError: vi.fn(), root: document.createElement('div') };
  (S as { ui: unknown }).ui = fakeUi;
  return { p: p as unknown as PlayerSession, engine };
}

beforeEach(() => { playView.mockClear(); searchAndPlay.mockClear(); releaseLocal.mockClear(); localStorage.clear(); });

describe('switchToView', () => {
  it('bascule sur une autre source à la même position, compteurs remis à zéro', () => {
    const { p } = session();
    const allow = (v: SourceView) => v.index === 1;
    expect(switchToView(Y, allow)).toBe(true);
    expect(playView).toHaveBeenCalledWith(Y, 42);
    expect(p.attempts).toBe(0);
    expect(p.tried.size).toBe(0);
    expect(p.fallbackFilter).toBe(allow);
    expect(p.partySwitch).toBe(true);
    expect(fakeUi.toast).toHaveBeenCalled();
  });

  it('même source ou pas de session : rien', () => {
    session();
    expect(switchToView(X)).toBe(false);
    expect(switchToView(null)).toBe(false);
    (S as { P: unknown }).P = null;
    expect(switchToView(Y)).toBe(false);
    expect(playView).not.toHaveBeenCalled();
  });
});

describe('nextCandidate', () => {
  it('lecture directe de la même source d’abord, puis la meilleure autre source', () => {
    const { p } = session({ hint: { url: 'u', probe: null, fastDirect: true } });
    expect(nextCandidate(p, [{ view: X, direct: false }])).toEqual({ view: X, direct: true });
    const next = nextCandidate(p, [{ view: X, direct: false }, { view: X, direct: true }]);
    expect(next).toEqual({ view: Y, direct: false });
  });

  it('plus aucune source : null', () => {
    const { p } = session({ ranked: [X] });
    expect(nextCandidate(p, [{ view: X, direct: false }])).toBeNull();
  });
});

describe('streamInstead', () => {
  it('hors ligne : simple message, le fichier reste', () => {
    const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    session();
    streamInstead();
    expect(fakeUi.toast).toHaveBeenCalled();
    expect(searchAndPlay).not.toHaveBeenCalled();
    online.mockRestore();
  });

  it('en ligne : moteur détruit, recherche relancée depuis la position (au-delà de 5 s)', () => {
    const { p, engine } = session({ localFailed: true });
    streamInstead({ picker: true });
    expect(engine.destroy).toHaveBeenCalled();
    expect(releaseLocal).toHaveBeenCalledWith(p);
    expect(p.localFailed).toBe(false);
    expect(p.seekStart).toBe(42);
    expect(p.view).toBeNull();
    expect(fakeUi.root.classList.contains('is-searching')).toBe(true);
    expect(fakeUi.setLoading).toHaveBeenCalledWith('Film', expect.any(String), '');
    expect(searchAndPlay).toHaveBeenCalledWith(p, p.req, { picker: true });
  });
});
