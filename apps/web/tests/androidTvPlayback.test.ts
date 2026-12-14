// Android TV (Chromecast Google TV 4K — S905D3, 2 Go RAM, pas d'AV1 matériel) :
// classement matériel des sources, 0 sonde réseau serverAlive(), 0 attente 400 ms mpv,
// 0 écriture DOM HUD quand les contrôles sont masqués, et démarrage parallélisé.
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Capacitor } from '@capacitor/core';
import {
  devicePenalty, isAv1Info, isDolbyVisionOnlyInfo, isHeavyRemuxInfo, pickAutoplay,
  type DeviceHardwareCaps,
} from '../src/data/sources';
import type { Stream } from '../src/data/stream';
import { initDeviceHardwareCaps, deviceHardwareCaps, setDeviceHardwareCapsForTest } from '../src/player/caps';
import { chooseEngine, detectCaps, type EngineInput } from '../src/player/engine';
import { MpvEngine } from '../src/player/engines';
import { mpvLangPref } from '../src/player/androidMpv';
import { resetServerAliveCache, serverAlive, setShellServerAddress } from '../src/player/server';
import { createPlayerUI } from '../src/player/ui';
import { syncVisibleHud } from '../src/player/hudSync';
import { POLL_EVERY_MS, recommendFor } from '../src/sources/load';
import { toSourceViews } from '../src/sources/info';
import { recommend } from '../src/sources/rank';

const CCGTV_CAPS: DeviceHardwareCaps = {
  totalMemMb: 2048,
  isTv: true,
  hwCodecs: { avc: true, hevc: true, vp9: true, av1: false, dolbyVision: false },
};

const SHIELD_CAPS: DeviceHardwareCaps = {
  totalMemMb: 4096,
  isTv: true,
  hwCodecs: { avc: true, hevc: true, vp9: true, av1: true, dolbyVision: true },
};

function makeStream(overrides: Partial<{
  name: string;
  codec: string;
  source: string;
  hdr: string[];
  score: number;
  cached: boolean;
  estBitrateKbps: number | null;
  languages: Array<'fr' | 'en' | 'original' | 'multi'>;
  resolution: '1080p' | '2160p' | '720p';
  height: number;
}>): Stream {
  const codec = overrides.codec ?? 'HEVC';
  const source = overrides.source ?? 'WEB-DL';
  const resolution = overrides.resolution ?? '1080p';
  const height = overrides.height ?? (resolution === '2160p' ? 2160 : resolution === '720p' ? 720 : 1080);
  const filename = overrides.name ?? `Film.2025.${resolution}.${source}.${codec}.mkv`;
  return {
    name: filename,
    url: `https://cdn.example.com/${encodeURIComponent(filename)}`,
    behaviorHints: { filename },
    laststream: {
      resolution,
      height,
      source,
      codec,
      hdr: overrides.hdr ?? [],
      languages: overrides.languages ?? ['fr'],
      cached: overrides.cached ?? true,
      score: overrides.score ?? 500,
      estBitrateKbps: overrides.estBitrateKbps === undefined ? 8000 : overrides.estBitrateKbps,
      filename,
    },
  };
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  localStorage.clear();
  setShellServerAddress('');
  resetServerAliveCache();
  setDeviceHardwareCapsForTest(null);
  document.body.innerHTML = '';
});

describe('classement matériel Android TV (AV1, DV seul, REMUX 2 Go, cache)', () => {
  it('déclasse fortement AV1 sans décodeur matériel, même avec un score supérieur', () => {
    const av1 = makeStream({ name: 'Film.1080p.WEB-DL.AV1.mkv', codec: 'AV1', score: 900 });
    const hevc = makeStream({ name: 'Film.1080p.WEB-DL.HEVC.mkv', codec: 'HEVC', score: 600 });
    expect(isAv1Info({ codec: 'AV1', filename: 'x' })).toBe(true);
    expect(pickAutoplay([av1, hevc], null, 'fr', { hwCaps: CCGTV_CAPS })?.stream).toBe(hevc);
    // Sans autre choix, l'AV1 reste utilisable.
    expect(pickAutoplay([av1], null, 'fr', { hwCaps: CCGTV_CAPS })?.stream).toBe(av1);
    // Avec AV1 matériel (ou sans hwCaps), le meilleur score gagne.
    expect(pickAutoplay([av1, hevc], null, 'fr', { hwCaps: SHIELD_CAPS })?.stream).toBe(av1);
    expect(pickAutoplay([av1, hevc], null, 'fr', { hwCaps: null })?.stream).toBe(av1);
  });

  it('pénalise Dolby Vision seul sans HDR10 quand DV n’est pas géré, mais garde DV+HDR10', () => {
    const dvOnly = makeStream({ name: 'Film.1080p.DV.HEVC.mkv', hdr: ['DV'], score: 900 });
    const dvHdr10 = makeStream({ name: 'Film.1080p.DV.HDR10.HEVC.mkv', hdr: ['DV', 'HDR10'], score: 700 });
    expect(isDolbyVisionOnlyInfo({ hdr: ['DV'], filename: '' })).toBe(true);
    expect(isDolbyVisionOnlyInfo({ hdr: ['DV', 'HDR10'], filename: '' })).toBe(false);
    expect(pickAutoplay([dvOnly, dvHdr10], null, 'fr', { hwCaps: CCGTV_CAPS })?.stream).toBe(dvHdr10);
    expect(pickAutoplay([dvOnly, dvHdr10], null, 'fr', { hwCaps: SHIELD_CAPS })?.stream).toBe(dvOnly);
  });

  it('sur appareil < 3 Go : déclasse les REMUX > 20 Mb/s et préfère les sources en cache', () => {
    const remux = makeStream({ name: 'Film.1080p.REMUX.HEVC.mkv', source: 'REMUX', estBitrateKbps: 35_000, score: 950, cached: true });
    const uncached = makeStream({ name: 'Film.1080p.BluRay.HEVC.mkv', source: 'BluRay', estBitrateKbps: 12_000, score: 850, cached: false });
    const webdl = makeStream({ name: 'Film.1080p.WEB-DL.HEVC.mkv', source: 'WEB-DL', estBitrateKbps: 8_000, score: 700, cached: true });
    expect(isHeavyRemuxInfo({ source: 'REMUX', filename: '', estBitrateKbps: 35_000 })).toBe(true);
    expect(isHeavyRemuxInfo({ source: 'REMUX', filename: '', estBitrateKbps: 15_000 })).toBe(false);
    expect(pickAutoplay([remux, uncached, webdl], null, 'fr', { hwCaps: CCGTV_CAPS })?.stream).toBe(webdl);
    // Sur >= 4 Go, le REMUX au meilleur score reste prioritaire.
    expect(pickAutoplay([remux, uncached, webdl], null, 'fr', { hwCaps: SHIELD_CAPS })?.stream).toBe(remux);
  });

  it('recommend() et recommendFor() propagent deviceHardwareCaps()', () => {
    const av1 = makeStream({ name: 'Film.1080p.AV1.mkv', codec: 'AV1', score: 900 });
    const h264 = makeStream({ name: 'Film.1080p.H264.mkv', codec: 'AVC', score: 500 });
    const views = toSourceViews([av1, h264]);
    expect(recommend(views, null, 'fr', { hwCaps: CCGTV_CAPS })?.view.codec).toBe('AVC');

    // Simule Android (inShell = true via LaststreamMpv)
    vi.spyOn(Capacitor, 'isNativePlatform').mockReturnValue(true);
    vi.spyOn(Capacitor, 'isPluginAvailable').mockImplementation((name) => name === 'LaststreamMpv');
    setDeviceHardwareCapsForTest(CCGTV_CAPS);
    expect(recommendFor(views, null)?.view.codec).toBe('AVC');
    expect(devicePenalty(views[0]!.info!, CCGTV_CAPS)).toBeGreaterThan(devicePenalty(views[1]!.info!, CCGTV_CAPS));
  });

  it('initDeviceHardwareCaps() lit LaststreamDisplay.getCapabilities() et mémorise le résultat', async () => {
    const getCapabilities = vi.fn(async () => ({
      totalMemMb: 1998,
      isTv: true,
      hwCodecs: { avc: true, hevc: true, vp9: true, av1: false, dolbyVision: false },
    }));
    const caps = await initDeviceHardwareCaps({ getCapabilities });
    expect(caps).toEqual({
      totalMemMb: 1998,
      isTv: true,
      hwCodecs: { avc: true, hevc: true, vp9: true, av1: false, dolbyVision: false },
    });
    expect(deviceHardwareCaps()).toEqual(caps);
  });
});

describe('démarrage rapide Android (serverAlive, MpvEngine, chooseEngine, polling)', () => {
  it('serverAlive() ne fait AUCUN appel réseau sur Android sans serveur local configuré', async () => {
    vi.spyOn(Capacitor, 'isNativePlatform').mockReturnValue(true);
    vi.spyOn(Capacitor, 'isPluginAvailable').mockImplementation((name) => name === 'LaststreamMpv');
    const fetchSpy = vi.fn(async () => new Response('{}'));
    vi.stubGlobal('fetch', fetchSpy);
    expect(await serverAlive(Date.now() + 1e9)).toBe(false);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('MpvEngine sur Android démarre sans pause de 400 ms et envoie alang/slang avant loadfile', async () => {
    vi.useFakeTimers();
    try {
      const sent: Array<[string, unknown]> = [];
      const ipc = {
        kind: 'android' as const,
        info: { platform: 'android' },
        send: (e: string, a?: unknown) => { sent.push([e, a]); },
        on: () => undefined,
      };
      const eng = new MpvEngine(ipc, document.createElement('div'));
      let resolved = false;
      const p = eng.load({
        url: 'https://cdn.example.com/movie.mkv',
        startAt: 42,
        alang: mpvLangPref(['fr']),
        slang: mpvLangPref(['fr']),
      }).then(() => { resolved = true; });
      await Promise.resolve();
      // Résolu immédiatement sans avancer d'horloge (pas de setTimeout 400 ms)
      await p;
      expect(resolved).toBe(true);
      const idxAlang = sent.findIndex(([e, a]) => e === 'mpv-set-prop' && Array.isArray(a) && a[0] === 'alang' && a[1] === 'fr,fra,fre');
      const idxSlang = sent.findIndex(([e, a]) => e === 'mpv-set-prop' && Array.isArray(a) && a[0] === 'slang' && a[1] === 'fr,fra,fre');
      const idxLoad = sent.findIndex(([e, a]) => e === 'mpv-command' && Array.isArray(a) && a[0] === 'loadfile');
      expect(idxAlang).toBeGreaterThanOrEqual(0);
      expect(idxSlang).toBeGreaterThanOrEqual(0);
      expect(idxAlang).toBeLessThan(idxLoad);
      expect(idxSlang).toBeLessThan(idxLoad);
      // Syntaxe moderne (-1) utilisée sur Android même avant mpv-version
      expect(sent[idxLoad]?.[1]).toEqual(['loadfile', 'https://cdn.example.com/movie.mkv', 'replace', '-1', 'start=+42']);
    } finally {
      vi.useRealTimers();
    }
  });

  it('chooseEngine() sur Android avec mpv ne bascule jamais vers libVLC, tout en gardant libVLC sur PC', () => {
    const caps = detectCaps(() => '', { chromium: true, maxChannels: 2 });
    const base: EngineInput = { shell: false, serverUp: false, probe: null, caps, notWebReady: false, name: 'film.mkv' };
    expect(chooseEngine({ ...base, native: true, androidMpv: true, desktopEngine: 'libvlc' })).toMatchObject({ engine: 'mpv', backend: 'mpv', host: 'android' });
    expect(chooseEngine({ ...base, shell: true, desktopEngine: 'libvlc', libvlcAvailable: true })).toMatchObject({ engine: 'mpv', backend: 'libvlc' });
  });

  it('POLL_EVERY_MS est abaissé à 600 ms pour réduire la latence de recherche', () => {
    expect(POLL_EVERY_MS).toBe(600);
  });
});

describe('player/ui.ts : 0 mutation DOM de la barre quand les contrôles sont masqués', () => {
  function noopHandlers() {
    return new Proxy({} as Record<string, (...a: unknown[]) => unknown>, {
      get: () => () => undefined,
    });
  }

  it('ne touche ni barre, ni temps, ni ARIA tant que is-ui est absent, puis synchronise au wake()', () => {
    const ui = createPlayerUI(noopHandlers() as never);
    ui.root.classList.add('is-ui');
    ui.update({ time: 10, duration: 100, paused: false, buffering: false, buffered: [[0, 30]], volume: 1, muted: false, pip: false });
    const played = ui.root.querySelector<HTMLElement>('.lp-played')!;
    const thumb = ui.root.querySelector<HTMLElement>('.lp-thumb')!;
    const buf = ui.root.querySelector<HTMLElement>('.lp-buf')!;
    const timeEl = ui.root.querySelector<HTMLElement>('.lp-time')!;
    const seek = ui.root.querySelector<HTMLElement>('.lp-seek')!;
    const ends = ui.root.querySelector<HTMLElement>('.lp-ends')!;
    expect(played.style.width).toBe('10%');

    // Masquage des contrôles (lecture plein écran) : aucune écriture DOM sur les updates suivants
    ui.hideControls();
    expect(ui.root.classList.contains('is-ui')).toBe(false);
    ui.setEndsAt('Fin à 22 h 30');
    ui.update({ time: 50, duration: 100, paused: false, buffering: false, buffered: [[0, 80]], volume: 1, muted: false, pip: false });
    expect(played.style.width).toBe('10%');
    expect(thumb.style.left).toBe('10%');
    expect(buf.style.width).toBe('30%');
    expect(timeEl.textContent).toBe('0:10 / 1:40');
    expect(seek.getAttribute('aria-valuenow')).toBe('10');
    expect(ends.textContent).toBe('');

    // Réveil des contrôles : une synchronisation unique met tout à jour
    ui.wake();
    expect(ui.root.classList.contains('is-ui')).toBe(true);
    expect(played.style.width).toBe('50%');
    expect(thumb.style.left).toBe('50%');
    expect(buf.style.width).toBe('80%');
    expect(timeEl.textContent).toBe('0:50 / 1:40');
    expect(seek.getAttribute('aria-valuenow')).toBe('50');
    expect(ends.textContent).toBe('Fin à 22 h 30');
  });

  it('syncVisibleHud() met directement à jour barre, temps restant et marqueurs', () => {
    const ui = createPlayerUI(noopHandlers() as never);
    const setMarks = vi.fn();
    const setIcon = vi.fn();
    const q = <T extends HTMLElement = HTMLElement>(sel: string) => ui.root.querySelector<T>(sel)!;
    syncVisibleHud(
      { root: ui.root, seek: q('.lp-seek'), vs: q<HTMLInputElement>('.lp-vol input'), q, setIcon, setMarks },
      { time: 30, duration: 120, paused: true, buffering: false, buffered: [[0, 60]], volume: 0.5, muted: false, pip: true },
      { dragging: false, remaining: true, marks: [], endsText: 'Fin à 23 h 00' },
    );
    expect(q('.lp-played').style.width).toBe('25%');
    expect(q('.lp-buf').style.width).toBe('50%');
    expect(q('.lp-time').textContent).toBe('−1:30 / 2:00');
    expect(q('.lp-ends').textContent).toBe('Fin à 23 h 00');
    expect(setMarks).toHaveBeenCalledWith([]);
  });
});

const INDEX_HTML = fs.readFileSync(path.resolve(__dirname, '../index.html'), 'utf8');

describe('démarrage parallélisé : ls-player-starting + loadProgress // loadSources', () => {
  it('émet ls-player-starting à l’ouverture d’une session et lance loadProgress + loadSources en parallèle', async () => {
    document.documentElement.innerHTML = INDEX_HTML;
    const { reloadSettings, SETTINGS_STORAGE_KEY } = await import('../src/data/config');
    localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify({ lastAddonUrl: 'https://addon.example.test' }));
    reloadSettings();
    const fired = vi.fn();
    window.addEventListener('ls-player-starting', fired);
    const { initSession } = await import('../src/player/sessionOpen');
    const { closePlayer } = await import('../src/player/sessionClose');
    const { searchAndPlay } = await import('../src/player/session');
    const { LocalUserStore, setUserStore } = await import('../src/data/userStore');
    const loadMod = await import('../src/sources/load');
    let resolveProg!: () => void;
    let sourcesStartedWhileProgPending = false;
    let progResolved = false;
    const baseStore = new LocalUserStore();
    setUserStore(Object.assign(baseStore, {
      loadProgress: () => new Promise<void>((res) => { resolveProg = () => { progResolved = true; res(); }; }),
    }));
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => {
      if (!progResolved) sourcesStartedWhileProgPending = true;
      return new Response(JSON.stringify({ streams: [] }), { status: 200, headers: { 'content-type': 'application/json' } });
    });
    try {
      const p = await initSession({ type: 'movie', id: '550', name: 'Fight Club', key: 'movie:550' }, [], null);
      expect(fired).toHaveBeenCalledTimes(1);
      const run = searchAndPlay(p, { type: 'movie', id: '550', name: 'Fight Club', key: 'movie:550', imdb: 'tt0137523' }, { noCache: true, picker: true });
      await new Promise((r) => setTimeout(r, 20));
      expect(typeof resolveProg).toBe('function');
      resolveProg();
      await run;
      expect(sourcesStartedWhileProgPending).toBe(true);
      expect(loadMod.POLL_EVERY_MS).toBe(600);
    } finally {
      window.removeEventListener('ls-player-starting', fired);
      fetchSpy.mockRestore();
      setUserStore(new LocalUserStore());
      closePlayer();
    }
  });
});
