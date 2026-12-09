// Sous-titres calés sur la voix et karaoké côté session (sessionKaraoke.ts) : synchro automatique au premier sous-titre,
// autre version qui colle mieux, vérification en cours de film, mot touché, bouton « Synchroniser », lecteur natif Android
// (karaoké dessiné par le natif, ou décalage seul). Module du karaoké, pistes et réseau simulés.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PlayerSession } from '../src/player/sessionTypes';

const h = vi.hoisted(() => {
  const result = (offset: number, score = 5) => ({ offset, rate: 1, score, trusted: true });
  return {
    result,
    sync: vi.fn(async () => ({ result: result(2.04) as unknown, samples: [{ t: 1, v: 1 }] })),
    recheck: vi.fn(async () => result(4.5) as unknown),
    findSync: vi.fn(() => null as unknown),
    tracks: [] as Array<Record<string, unknown>>,
    selectSubtitle: vi.fn(async () => undefined),
    saveSync: vi.fn(),
    karaoke: { update: vi.fn(), dispose: vi.fn(), times: vi.fn(() => new Float32Array([0, 1])) },
    view: { wake: vi.fn(), stop: vi.fn() },
    viewSource: null as null | Record<string, () => unknown>,
    native: { update: vi.fn(), dispose: vi.fn(), word: vi.fn(), add: vi.fn() },
    popover: vi.fn(),
    reader: { size: 1e6, duration: 3600, startTime: 0, read: vi.fn(async () => ({ data: new Float32Array(4), rate: 16000 })), close: vi.fn() },
  };
});

vi.mock('../src/karaoke/index', () => ({
  syncFromAudio: h.sync,
  recheckFromAudio: h.recheck,
  openAudio: async () => h.reader,
  directFetchRange: () => () => undefined,
  modelIsCached: async () => false,
  speechInWorker: async () => new Float32Array(1),
  SYNC_RATES: [1],
  createKaraoke: () => h.karaoke,
  createKaraokeView: (src: Record<string, () => unknown>) => { h.viewSource = src; return h.view; },
  createNativeKaraoke: (o: { send(x: unknown): void; setDelay(ms: number): void; wordInfo(x: unknown): void }) => { o.send({ x: 1 }); o.setDelay(0); o.wordInfo({}); return h.native; },
  showWordPopover: h.popover,
  closeWordPopover: vi.fn(),
  langKey: (l: string | undefined) => l || '',
  speakerSlots: (texts: string[]) => texts.map(() => [0]),
  SPEAKER_COLORS: ['#fff'],
  toInt16: (x: Float32Array) => x,
  resample: (x: Float32Array) => x,
}));
vi.mock('../src/player/subsync', async (orig) => ({
  ...(await orig<object>()),
  findSync: h.findSync,
  syncTrusted: (r: { trusted?: boolean } | null) => !!r && r.trusted === true,
}));
vi.mock('../src/player/sessionTracks', () => ({
  allSubtitleTracks: () => h.tracks,
  fetchTrackCues: async () => [{ start: 1, end: 2, text: 'a' }],
  saveSync: h.saveSync,
  selectSubtitle: h.selectSubtitle,
}));
vi.mock('../src/player/native', () => ({ nativeFetch: async () => new Response('1\n00:00:01,000 --> 00:00:02,000\nSalut\n') }));

const { S } = await import('../src/player/sessionState');
const k = await import('../src/player/sessionKaraoke');

const ext = (id: string, url: string, lang = 'en') => ({ id, url, lang, label: id, origin: 'external', selected: false });
const CUES = [{ start: 1, end: 2, text: 'Hello there' }, { start: 3, end: 4, text: 'General Kenobi' }];
let time = 10;
const htmlEngine = () => ({ kind: 'html', state: () => ({ time, paused: false }), pause: vi.fn() });
function session(engine: Record<string, unknown>, style: Record<string, string> = { karaoke: 'sweep', speakers: 'on' }): PlayerSession {
  S.P = {
    engine, mediaUrl: 'https://cdn.test/film.mkv', view: { stream: {} }, req: { key: 'movie:1', type: 'movie' }, meta: { title: 'Film' },
    subs: { cues: CUES, selectedId: 'a', external: h.tracks, native: false, offset: 0, shift: 0, rate: 1, rateId: 'none', style, sync: { state: 'idle', message: '' } },
  } as unknown as PlayerSession;
  return S.P;
}
const toasts = () => (S.ui as unknown as { toast: ReturnType<typeof vi.fn> }).toast.mock.calls.map((c) => String(c[0])).join(' | ');
/** Deux passages de la boucle : le premier charge le module du karaoké. */
async function ticks(p: PlayerSession, n = 2, st: { time: number; paused?: boolean } = { time }) {
  for (let i = 0; i < n; i++) { k.karaokeTick(p, st); await new Promise((r) => setTimeout(r, 5)); }
}

beforeEach(() => {
  time = 10;
  const root = document.createElement('div');
  root.innerHTML = '<div class="lp-subs is-karaoke"><span class="lp-sub-top"><span class="kw">Hello</span></span><span class="lp-sub-bot">Bonjour</span></div>';
  document.body.appendChild(root);
  S.ui = { root, toast: vi.fn(), refreshPanel: vi.fn() } as never;
  vi.stubGlobal('fetch', vi.fn(async () => new Response('', { status: 403 })));
});
afterEach(() => { k.stopKaraoke(); vi.unstubAllGlobals(); vi.clearAllMocks(); S.P = null; });

describe('calque : synchro puis karaoké', () => {
  it('cale le sous-titre sur les voix, lance le karaoké, revérifie en cours de film, puis s’arrête avec le réglage', async () => {
    h.tracks = [ext('a', 'https://subs.test/a.srt')];
    const p = session(htmlEngine());
    await ticks(p, 3);
    await vi.waitFor(() => expect(p.subs.offset).toBe(2));
    expect(toasts()).toContain('recalés sur les voix');
    await ticks(p, 1);
    expect(h.karaoke.update).toHaveBeenCalled();
    time = 3.5; // première réplique, recalée de +2 s
    expect(h.viewSource!.current!()).toMatchObject({ index: 0, colors: ['#fff'] });
    expect(h.viewSource!.playing!()).toBe(true);
    expect(h.viewSource!.line!()).not.toBeNull();
    // Mot touché : pause et bulle du mot, avec la phrase et sa traduction.
    const word = (S.ui as unknown as { root: HTMLElement }).root.querySelector('.kw') as HTMLElement;
    word.click();
    expect(h.popover).toHaveBeenCalledTimes(1);
    const ctx = h.popover.mock.calls[0]![2] as { sentence: string; sentenceTr: string; clip(): Promise<unknown> };
    expect(ctx.sentence).toBe('Hello');
    expect(ctx.sentenceTr).toBe('Bonjour');
    await ctx.clip();
    k.karaokeNudge();
    // Dix minutes plus tard : vérification, nouveau calage.
    time = 700;
    await ticks(p, 1, { time, paused: false });
    await vi.waitFor(() => expect(p.subs.offset).toBe(4.5));
    // Karaoké coupé : la synchro reste suivie, le karaoké s'arrête.
    p.subs.style.karaoke = 'off';
    await ticks(p, 1, { time });
    expect(h.karaoke.dispose).toHaveBeenCalled();
  });

  it('sous-titre qui ne colle pas : une autre version de la même langue est choisie, avec « Annuler »', async () => {
    h.tracks = [ext('a', 'https://subs.test/v1.srt'), ext('b', 'https://subs.test/v2.srt'), ext('c', 'https://subs.test/fr.srt', 'fr')];
    h.sync.mockResolvedValueOnce({ result: null, samples: [{ t: 1, v: 1 }] }).mockResolvedValueOnce({ result: null, samples: [{ t: 1, v: 1 }] });
    h.findSync.mockReturnValue(h.result(1.5));
    const p = session(htmlEngine(), { karaoke: 'off', speakers: 'off' });
    p.mediaUrl = 'https://cdn.test/autre.mkv';
    await ticks(p, 3);
    await vi.waitFor(() => expect(h.selectSubtitle).toHaveBeenCalledWith('b', true));
  });

  it('bouton « Synchroniser automatiquement » : calage déjà bon, rien ne change', async () => {
    h.tracks = [ext('a', 'https://subs.test/a.srt')];
    h.sync.mockResolvedValueOnce({ result: h.result(0), samples: [] });
    const p = session(htmlEngine(), { karaoke: 'off', speakers: 'off' });
    p.mediaUrl = 'https://cdn.test/bouton.mkv';
    expect(await k.audioSyncNow(p)).toBe('same');
  });

  it('pas de son lisible : le panneau dit pourquoi la synchro n’a rien fait', async () => {
    h.tracks = [ext('a', 'https://subs.test/a.srt')];
    const p = session(htmlEngine(), { karaoke: 'off', speakers: 'off' });
    p.mediaUrl = 'blob:local';
    await ticks(p, 3);
    await vi.waitFor(() => expect(p.subs.sync.message).toContain('impossible'));
  });
});

describe('lecteur natif Android', () => {
  it('karaoké dessiné par le natif : créé une fois, style changé envoyé seul', async () => {
    const setKaraoke = vi.fn();
    const engine = { kind: 'native', subs: [{ selected: true, url: 'https://subs.test/n.srt', lang: 'en' }], setKaraoke, setSubtitleDelay: vi.fn(), karaokeWordInfo: vi.fn(), on: vi.fn(), state: () => ({ time }) };
    const p = session(engine);
    await ticks(p, 2);
    expect(h.native.update).toHaveBeenCalledWith(10);
    p.subs.style.karaoke = 'glow';
    await ticks(p, 1);
    expect(setKaraoke).toHaveBeenLastCalledWith({ url: 'https://subs.test/n.srt', style: 'glow' });
  });

  it('karaoké coupé : la piste est seulement décalée sur les voix, avec « Annuler »', async () => {
    const setSubtitleDelay = vi.fn();
    const engine = { kind: 'native', subs: [{ selected: true, url: 'https://subs.test/seul.srt', lang: 'en' }], setSubtitleDelay, on: vi.fn(), state: () => ({ time }) };
    const p = session(engine, { karaoke: 'off', speakers: 'off' });
    await ticks(p, 2);
    await vi.waitFor(() => expect(setSubtitleDelay).toHaveBeenCalledWith(2000));
    expect(toasts()).toContain('recalés sur les voix');
  });
});

describe('recheckDue', () => {
  it('toutes les 10 minutes de film après le dernier calage', () => {
    expect(k.recheckDue(undefined, 900)).toBe(false);
    expect(k.recheckDue(100, 699)).toBe(false);
    expect(k.recheckDue(100, 700)).toBe(true);
  });
});
