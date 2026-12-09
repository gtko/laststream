// Pistes et sous-titres de la session (sessionTracks.ts) : choix automatique, sous-titres externes, sous-titre choisi, second
// sous-titre, passage en transcodage et synchro automatique. Session et moteurs simulés, réseau simulé au niveau fetch.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TrackApplier } from '../src/player/trackApply';
import type { PlayerSession } from '../src/player/sessionTypes';

const h = vi.hoisted(() => ({
  prefs: {} as Record<string, unknown>,
  external: [] as unknown[],
  audioSync: 'other' as string,
  probe: { ok: true } as Record<string, unknown>,
  supported: { ok: true } as Record<string, unknown>,
  sync: null as null | { offset: number; rate: number },
}));

vi.mock('../src/player/sessionState', async (orig) => ({
  ...(await orig<object>()),
  activeLangPrefs: () => h.prefs,
  originalLangOf: () => 'en',
}));
vi.mock('../src/player/sessionPlay', () => ({ playView: vi.fn() }));
vi.mock('../src/player/sessionFailover', () => ({ localFailure: vi.fn() }));
vi.mock('../src/player/sessionTick', () => ({ nudgeTick: vi.fn() }));
vi.mock('../src/player/sessionKaraoke.js', () => ({ audioSyncNow: vi.fn(async () => h.audioSync) }));
vi.mock('../src/player/server', async (orig) => ({ ...(await orig<object>()), serverAlive: async () => false }));
vi.mock('../src/player/extsubs', async (orig) => ({ ...(await orig<object>()), fetchExternalSubtitles: vi.fn(async () => h.external) }));
vi.mock('../src/player/audiolevel', () => ({ levelProbeSupported: () => h.supported, createLevelProbe: () => h.probe }));
vi.mock('../src/player/subsync', async (orig) => ({ ...(await orig<object>()), findSync: () => h.sync, syncTrusted: (r: unknown) => !!r }));

const { S } = await import('../src/player/sessionState');
const tracks = await import('../src/player/sessionTracks');
const { playView } = await import('../src/player/sessionPlay');
const { localFailure } = await import('../src/player/sessionFailover');

const PREFS = { audio: 'fr', native: 'fr', subs: 'fr', subsOn: true, subsAlways: false, learn: false, useMemory: true };
const SRT_LONG = '1\n00:00:01,000 --> 00:00:02,000\nBonjour\n\n2\n00:10:18,000 --> 00:10:20,000\nFin\n';
const SRT = '1\n00:00:01,000 --> 00:00:02,000\nBonjour\n';

type Fake = Record<string, ReturnType<typeof vi.fn> | string | boolean | (() => unknown) | Record<string, unknown>>;
function engine(kind: string, extra: Partial<Fake> = {}): Fake {
  return {
    kind,
    audioTracks: vi.fn(() => [{ id: 'a1', lang: 'fr', label: 'Français', codec: 'aac', channels: 2, selected: true }]),
    subtitleTracks: vi.fn(() => [] as unknown[]),
    setAudioTrack: vi.fn(), setSubtitleTrack: vi.fn(), setSecondarySubtitleTrack: vi.fn(), addSubtitles: vi.fn(), play: vi.fn(),
    supportsSecondary: () => kind === 'mpv',
    state: () => ({ time: 30, duration: 600, paused: false }),
    ...extra,
  };
}
const ext = (id: string, lang: string, url = 'https://subs.test/' + id + '.srt') => ({ id, lang, label: lang.toUpperCase(), codec: 'srt', forced: false, origin: 'external', renderable: true, url, selected: false });
const embedded = (id: string, lang: string) => ({ id, lang, label: lang, codec: 'subrip', forced: false, origin: 'embedded', renderable: true, selected: false });

function session(e: Fake, extra: Record<string, unknown> = {}): PlayerSession {
  const p = {
    token: 1, req: { key: 'movie:1', type: 'movie', id: '1' }, meta: { title: 'Film' }, imdb: '', mediaUrl: '',
    view: { index: 0, filename: 'f.mkv', sizeBytes: 1e9, hasFrench: true, stream: {} }, engine: e,
    subs: {
      external: [], loadedFor: null, loading: false, loadSeq: 0, selectedId: null, secondaryId: null, cues2: [], native2: false, shift2: 0,
      swapped: false, cues: [], offset: 0, rate: 1, rateId: 'none', shift: 0, rateHint: '', style: { mode: 'auto' }, native: false,
      nativeCues: [], styleOpen: false, sync: { state: 'idle', message: '' }, syncKey: '',
    },
    applier: new TrackApplier(), probeTracks: { audio: [], subtitles: [], startTime: 2, durationSec: 600 },
    defaultsDone: false, tried: new Set(), forceHls: false, ...extra,
  };
  S.P = p as unknown as PlayerSession;
  return S.P;
}
const toast = () => (S.ui as unknown as { toast: ReturnType<typeof vi.fn> }).toast;
const toasts = () => toast().mock.calls.map((c) => String(c[0])).join(' | ');
const flush = () => new Promise((r) => setTimeout(r, 0));

beforeEach(() => {
  localStorage.clear();
  h.prefs = { ...PREFS };
  h.external = [];
  h.sync = null;
  h.supported = { ok: true };
  h.probe = { ok: true, samples: [], start: vi.fn(), stop: vi.fn(), seconds: () => 0 };
  S.ui = { video: document.createElement('video'), toast: vi.fn(), refreshPanel: vi.fn(), closePanel: vi.fn() } as never;
  vi.stubGlobal('fetch', vi.fn(async () => new Response(SRT)));
  vi.mocked(playView).mockClear();
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); S.P = null; });

describe('choix automatique des pistes', () => {
  it('lecteur web : audio et sous-titres appliqués une fois, puis les pistes tardives complètent', async () => {
    const e = engine('html', { subtitleTracks: vi.fn(() => [embedded('s1', 'fr')]) });
    const p = session(e);
    tracks.onTracks();
    expect(p.defaultsDone).toBe(true);
    expect(tracks.trackContext().canSecondary?.(ext('x', 'en') as never)).toBe(true);
    expect(tracks.effectiveSubMode()).toBe('auto');
    await flush();
    tracks.onTracks(); // pistes déjà choisies : complément seulement
    expect(p.audioLang).toBeDefined();
  });

  it('sans piste audio annoncée, la langue retenue vient de la source (VF)', async () => {
    const e = engine('html', { audioTracks: vi.fn(() => []) });
    const p = session(e);
    vi.useFakeTimers();
    tracks.onReady();
    vi.advanceTimersByTime(800);
    expect(p.audioLang).toBe('fr');
  });

  it('lecteur natif Android : pistes appliquées un instant après le début, sous-titres de la démo ajoutés au lecteur', async () => {
    vi.useFakeTimers();
    const e = engine('native', { subtitleTracks: vi.fn(() => [embedded('3', 'fr')]) });
    const p = session(e, { demoSubs: [{ id: 'd.srt', url: 'https://demo.test/d.srt', lang: 'fr', release: 'Démo' }] });
    tracks.onReady();
    await vi.advanceTimersByTimeAsync(800);
    expect(e.addSubtitles).toHaveBeenCalled();
    expect(p.defaultsDone).toBe(true);
    expect(p.audioLang).toBe('fr');
    tracks.onTracks();
    await vi.advanceTimersByTimeAsync(2000);
    expect(p.extSettled).toBe(true);
  });

  it('lecteur natif : sous-titres externes trouvés pour le titre IMDb, passés au lecteur', async () => {
    h.external = [ext('o1', 'fr')];
    const e = engine('native');
    session(e, { imdb: 'tt1' });
    await tracks.ensureExternalSubs(true);
    expect(e.addSubtitles).toHaveBeenCalled();
  });

  it('mode apprentissage sans piste audio connue : un seul message groupé', async () => {
    h.prefs = { ...PREFS, learn: true, subs: 'en' };
    const e = engine('html', { audioTracks: vi.fn(() => []), subtitleTracks: vi.fn(() => [embedded('s1', 'en')]) });
    session(e);
    tracks.onTracks();
    await flush();
    await flush();
    expect(toast()).toHaveBeenCalled();
  });

  it('fichier téléchargé dont le navigateur ne décode pas l’image : échec explicite', () => {
    const e = engine('html');
    session(e, { view: { index: -1, local: true, filename: 'f.mkv', stream: {} } });
    tracks.onReady();
    expect(localFailure).toHaveBeenCalledWith('video');
  });
});

describe('passage en transcodage', () => {
  it('relance la source en cours en HLS, à la position actuelle', () => {
    const p = session(engine('html'));
    tracks.forceTranscoding();
    expect(p.forceHls).toBe(true);
    expect(playView).toHaveBeenCalledWith(p.view, 30);
    expect(tracks.transcodeAction()).toBeUndefined();
  });

  it('toastBusy occupe l’emplacement du message', () => {
    const p = session(engine('html'));
    tracks.toastBusy(p, 'Bonjour', 3000);
    expect(p.toastBusyUntil).toBeGreaterThan(Date.now());
    expect(toasts()).toContain('Bonjour');
  });
});

describe('sous-titre choisi', () => {
  it('piste externe : répliques chargées, vitesse corrigée quand elles dépassent la fin du film', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(SRT_LONG)));
    const e = engine('html');
    const p = session(e);
    p.subs.external = [ext('o1', 'fr')] as never;
    await tracks.selectSubtitle('o1');
    expect(p.subs.cues.length).toBe(2);
    expect(p.subs.rateId).not.toBe('none');
    expect(toasts()).toContain('vitesse corrigée');
    tracks.saveSync();
    expect(localStorage.length).toBeGreaterThan(0);
  });

  it('piste vide, piste illisible, piste embarquée et désactivation', async () => {
    const e = engine('mpv', { subtitleTracks: vi.fn(() => [embedded('5', 'fr')]) });
    const p = session(e);
    p.subs.external = [ext('vide', 'fr'), ext('ko', 'en')] as never;
    vi.stubGlobal('fetch', vi.fn(async () => new Response('')));
    await tracks.selectSubtitle('vide');
    expect(toasts()).toContain('vide ou illisible');
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('réseau'); }));
    await tracks.selectSubtitle('ko');
    expect(toasts()).toContain('Impossible de charger');
    await tracks.selectSubtitle('5');
    expect(e.setSubtitleTrack).toHaveBeenLastCalledWith('5');
    expect(p.subs.native).toBe(true);
    await tracks.selectSubtitle(null);
    expect(e.setSubtitleTrack).toHaveBeenLastCalledWith(null);
    expect(toasts()).toContain('Sous-titres désactivés');
  });
});

describe('second sous-titre', () => {
  it('mpv : deux pistes embarquées affichées par mpv, échangées (la langue apprise en haut), puis retirées', async () => {
    const e = engine('mpv', { subtitleTracks: vi.fn(() => [embedded('1', 'en'), embedded('2', 'fr')]), p: {}, ipc: { info: {}, send: vi.fn() } });
    const p = session(e);
    p.subs.selectedId = '1';
    p.subs.native = true;
    await tracks.selectSecondary('2');
    expect(p.subs.swapped).toBe(true);
    expect(e.setSecondarySubtitleTrack).toHaveBeenCalledWith('1');
    tracks.clearSecondary();
    expect(p.subs.secondaryId).toBeNull();
    await tracks.selectSecondary('2'); // premier sous-titre externe : pas d'échange
    await tracks.selectSecondary(null);
    expect(p.subs.secondaryId).toBeNull();
  });

  it('mpv qui transmet le texte : la page dessine les deux, mpv les masque ; retrait rend l’affichage à mpv', async () => {
    const send = vi.fn();
    const e = engine('mpv', { subtitleTracks: vi.fn(() => [embedded('1', 'en'), embedded('2', 'fr')]), p: { 'sub-text': 'Hi' }, ipc: { info: {}, send } });
    const p = session(e);
    p.subs.selectedId = '1';
    p.subs.native = true;
    await tracks.selectSecondary('2');
    expect(e.setSecondarySubtitleTrack).toHaveBeenLastCalledWith('2');
    expect(send).toHaveBeenCalledWith('mpv-set-prop', ['sub-visibility', false]);
    tracks.clearSecondary();
    expect(send).toHaveBeenLastCalledWith('mpv-set-prop', ['secondary-sub-visibility', true]);
  });

  it('lecteur web : piste embarquée refusée, piste externe chargée ou vide', async () => {
    const e = engine('html', { subtitleTracks: vi.fn(() => [embedded('1', 'en')]) });
    const p = session(e);
    p.subs.external = [ext('o1', 'fr'), ext('o2', 'de')] as never;
    await tracks.selectSecondary('1');
    expect(p.subs.secondaryId).toBeNull();
    await tracks.selectSecondary('o1');
    expect(p.subs.cues2.length).toBe(1);
    vi.stubGlobal('fetch', vi.fn(async () => new Response('')));
    await tracks.selectSecondary('o2');
    expect(p.subs.secondaryId).toBeNull();
    expect(toast().mock.calls.length).toBeGreaterThanOrEqual(2);
  });
});

describe('synchro automatique sur les voix', () => {
  it('déjà calés, ou résultat peu fiable : message dans le panneau', async () => {
    const p = session(engine('html'));
    h.audioSync = 'same';
    tracks.startAutoSync();
    await vi.waitFor(() => expect(p.subs.sync.message).toContain('déjà calés'));
    h.audioSync = 'unsure';
    tracks.startAutoSync();
    await vi.waitFor(() => expect(p.subs.sync.message).toContain('peu fiable'));
  });

  it('repli par l’écoute de la lecture, puis calage appliqué et mémorisé', async () => {
    const e = engine('html');
    const p = session(e);
    p.subs.syncKey = 'f#o1';
    p.subs.cues = [{ start: 1, end: 2, text: 'a' }] as never;
    h.audioSync = 'other';
    tracks.startAutoSync();
    await vi.waitFor(() => expect(p.subs.sync.state).toBe('collecting'));
    expect(e.play).toHaveBeenCalled();
    h.sync = { offset: 2.04, rate: 1 };
    tracks.finishAutoSync();
    expect(p.subs.offset).toBeCloseTo(2);
    expect(toasts()).toContain('Sous-titres calés');
    tracks.stopAutoSync();
    expect(p.subs.sync.state).toBe('idle');
  });

  it('écoute impossible : autre moteur, navigateur sans WebAudio, sonde refusée, résultat peu fiable', async () => {
    h.audioSync = 'other';
    const mpv = session(engine('mpv'));
    tracks.startAutoSync();
    await vi.waitFor(() => expect(mpv.subs.sync.message).toContain('Son de cette source illisible'));
    const p = session(engine('html'));
    h.supported = { ok: false, reason: 'pas de WebAudio' };
    tracks.startAutoSync();
    await vi.waitFor(() => expect(p.subs.sync.message).toBe('pas de WebAudio'));
    h.supported = { ok: true };
    h.probe = { ok: false, reason: 'autre origine' };
    tracks.startAutoSync();
    await vi.waitFor(() => expect(p.subs.sync.message).toBe('autre origine'));
    p.subs.sync = { state: 'collecting', message: '', probe: { ok: true, samples: [], start() {}, stop() {}, seconds: () => 0 } };
    h.sync = null;
    tracks.finishAutoSync();
    expect(p.subs.sync.message).toContain('peu fiable');
  });
});
