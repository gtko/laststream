/* Clip à partager depuis le lecteur : quand le proposer, ce que reçoit le panneau, lecture des plages avec repli et aperçu. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const casting = vi.hoisted(() => ({ on: false }));
vi.mock('../src/player/sessionCast.js', () => ({ isCasting: () => casting.on }));
const seekTo = vi.hoisted(() => vi.fn());
vi.mock('../src/player/sessionActions.js', () => ({ seekTo }));
const view = vi.hoisted(() => ({ deps: null as null | Record<string, unknown>, fail: false, close: vi.fn() }));
vi.mock('../src/player/clipView', () => ({
  openClipView: (d: Record<string, unknown>) => { if (view.fail) throw new Error('boom'); view.deps = d; },
  closeClipView: view.close,
}));

const { S } = await import('../src/player/sessionState');
const { canClip, clipOpen, closeClip, openClip } = await import('../src/player/sessionClip');
import type { PlayerSession, PlayerUI } from '../src/player/sessionTypes';
import type { FetchRange } from '../src/thumbs/bytes';

interface Eng { kind: string; st: { time: number; duration: number; paused: boolean; ended: boolean }; state(): Eng['st']; play: () => void; pause: () => void }
function engine(): Eng {
  const e: Eng = { kind: 'html', st: { time: 30, duration: 600, paused: false, ended: false }, state() { return e.st; }, play: vi.fn(), pause: vi.fn(() => { e.st.paused = true; }) };
  return e;
}
const ui = { root: document.createElement('div'), toast: vi.fn() };

function session(over: Record<string, unknown> = {}): PlayerSession {
  return {
    view: { index: 0, stream: { url: 'http://10.0.0.3/b.mkv' } }, engine: engine(), local: null, choice: null,
    mediaUrl: 'http://10.0.0.2/a.mkv', req: { type: 'tv', name: 'Série' }, cur: { season: 2, episode: 3 }, meta: null, audioLang: 'fr',
    subs: { selectedId: 'fr', native: false, nativeCues: [], cues: [{ start: 1, end: 3, text: 'Salut' }], offset: 0, shift: 0, rate: 1 },
    ...over,
  } as unknown as PlayerSession;
}
const reply = (status: number) => ({ status, headers: { get: () => 'bytes 0-3/10' }, arrayBuffer: async () => new ArrayBuffer(4) });

beforeEach(() => {
  vi.stubGlobal('VideoEncoder', class {});
  vi.stubGlobal('VideoDecoder', class {});
  casting.on = false;
  view.deps = null;
  view.fail = false;
  ui.root.replaceChildren();
  ui.toast.mockClear();
  seekTo.mockClear();
  S.ui = ui as unknown as PlayerUI;
});
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); S.P = null; });

describe('clip à partager', () => {
  it('ne propose le clip que pour une source relisible par plages, avec une durée', () => {
    expect(canClip(session())).toBe(true);
    expect(canClip(null)).toBe(false);
    expect(canClip(session({ mediaUrl: 'https://cdn.example/live.m3u8' }))).toBe(false);
    expect(canClip(session({ mediaUrl: 'blob:abc' }))).toBe(false);
    expect(canClip(session({ choice: { engine: 'external' } }))).toBe(false);
    expect(canClip(session({ local: { id: 'dl:1' } }))).toBe(false);
    expect(canClip(session({ local: { id: 'demo:film' } }))).toBe(true);
    const p = session();
    (p.engine as unknown as Eng).st.duration = NaN;
    expect(canClip(p)).toBe(false);
    casting.on = true;
    expect(canClip(session())).toBe(false);
    casting.on = false;
    vi.stubGlobal('VideoEncoder', undefined);
    expect(canClip(session())).toBe(false);
  });

  it('ouvre le panneau en pause, avec le titre, l’épisode et le sous-titre figé', async () => {
    const p = session();
    S.P = p;
    await openClip();
    const d = view.deps!;
    expect((p.engine as unknown as Eng).pause).toHaveBeenCalled();
    expect(d).toMatchObject({ title: 'Série', season: 2, episode: 3, pos: 30, duration: 600, hasSubs: true, audioLang: 'fr' });
    expect((d.subtitleAt as (t: number) => string | null)(2)).toBe('Salut');
    expect((d.subtitleAt as (t: number) => string | null)(9)).toBeNull();
    expect((d.now as () => number)()).toBe(30);
    (d.toast as (m: string) => void)('ok');
    expect(ui.toast).toHaveBeenCalledWith('ok', 3500);
  });

  it('sans sous-titre dessiné par la page : pas d’incrustation', async () => {
    S.P = session({ req: { type: 'movie' }, meta: { title: 'Film' }, subs: { selectedId: 'fr', native: true, nativeCues: [] } });
    await openClip();
    expect(view.deps).toMatchObject({ title: 'Film', season: null, hasSubs: false });
    expect((view.deps!.subtitleAt as (t: number) => string | null)(1)).toBeNull();
    const p = session();
    (p.engine as unknown as Eng).kind = 'native';
    S.P = p;
    await openClip();
    expect(view.deps!.hasSubs).toBe(false);
  });

  it('lit les plages : repli sur le lien d’origine, puis s’y tient', async () => {
    const fetch = vi.fn(async (u: string) => { if (u.includes('10.0.0.2')) throw new TypeError('Failed to fetch'); return reply(206); });
    vi.stubGlobal('fetch', fetch);
    S.P = session();
    await openClip();
    const read = view.deps!.fetchRange as FetchRange;
    expect((await read(0, 3)).data.length).toBe(4);
    expect(fetch.mock.calls.map((c) => c[0])).toEqual(['http://10.0.0.2/a.mkv', 'http://10.0.0.3/b.mkv']);
    fetch.mockImplementation(async () => reply(500));
    await expect(read(4, 7)).rejects.toThrow('range_http_500');
  });

  it('échec réseau partout, sans pont natif : erreur « bloqué » ; autre échec : l’erreur d’origine', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch'); }));
    S.P = session();
    await openClip();
    await expect((view.deps!.fetchRange as FetchRange)(0, 3)).rejects.toThrow('clip_blocked');
    vi.stubGlobal('fetch', vi.fn(async () => reply(500)));
    S.P = session({ view: { index: 0, stream: {} } });
    await openClip();
    await expect((view.deps!.fetchRange as FetchRange)(0, 3)).rejects.toThrow('range_http_500');
    const ctl = new AbortController();
    ctl.abort();
    await expect((view.deps!.fetchRange as FetchRange)(0, 3, ctl.signal)).rejects.toThrow('range_http_500');
  });

  it('aperçu : va au début, lit, puis met en pause à la fin de la plage', async () => {
    vi.useFakeTimers();
    const p = session();
    S.P = p;
    await openClip();
    const eng = p.engine as unknown as Eng;
    (view.deps!.preview as (r: { start: number; end: number }) => void)({ start: 10, end: 20 });
    expect(seekTo).toHaveBeenCalledWith(10);
    expect(eng.play).toHaveBeenCalled();
    eng.pause = vi.fn();
    eng.st.time = 15;
    vi.advanceTimersByTime(100);
    expect(eng.pause).not.toHaveBeenCalled();
    eng.st.time = 20;
    vi.advanceTimersByTime(100);
    expect(eng.pause).toHaveBeenCalledTimes(1);
    (view.deps!.preview as (r: { start: number; end: number }) => void)({ start: 10, end: 20 });
    S.P = null;
    vi.advanceTimersByTime(100);
    (view.deps!.stopPreview as () => void)();
    (view.deps!.preview as (r: { start: number; end: number }) => void)({ start: 1, end: 2 });
    expect(seekTo).toHaveBeenCalledTimes(2);
  });

  it('panneau introuvable : message d’erreur ; fermeture du panneau ouvert', async () => {
    view.fail = true;
    S.P = session();
    await openClip();
    expect(ui.toast).toHaveBeenCalledWith(expect.stringContaining('clip'), 3000);
    expect(clipOpen()).toBe(false);
    closeClip();
    const el = document.createElement('div');
    el.className = 'lp-clip';
    ui.root.append(el);
    expect(clipOpen()).toBe(true);
    closeClip();
    await vi.waitFor(() => expect(view.close).toHaveBeenCalled());
  });
});
