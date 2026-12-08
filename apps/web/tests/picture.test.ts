import { afterEach, describe, expect, it } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { autoPicture, effectivePicture, mpvPicture, pictureChoice, storePictureChoice } from '../src/player/picture';
import { evalRpn, fragmentSource, parseHooks } from '../src/player/picture/hooks';
import { fitRect } from '../src/player/picture/glPicture';
import { MpvEngine } from '../src/player/engines.js';
import { settingsHtml } from '../src/player/panels.js';
import { enginePictureState, pictureHtml, setEnginePicture, setEngineSplit } from '../src/player/sessionPicture.js';
import { recordPlayerCapabilities, resetShell } from '../src/player/shell';

const SHADERS = join(__dirname, '../src/player/picture/shaders');
const read = (f: string) => readFileSync(join(SHADERS, f), 'utf8');

afterEach(() => { localStorage.clear(); resetShell(); });

describe('profil automatique (genre et année TMDB)', () => {
  it('animation ancienne → Anime ancien ; récente → Moderne', () => {
    expect(autoPicture({ genreIds: [16, 10765], year: '1998' }).profile).toBe('anime');
    expect(autoPicture({ genreIds: [16], year: '2009' }).profile).toBe('anime');
    expect(autoPicture({ genreIds: [16], year: '2010' }).profile).toBe('modern');
  });

  it('film ancien → Film ancien ; récent ou inconnu → Moderne', () => {
    expect(autoPicture({ genreIds: [18], year: '1962' })).toEqual({ profile: 'film', reason: 'sorti en 1962' });
    expect(autoPicture({ genreIds: [18], year: '1999-05-01' }).profile).toBe('film');
    expect(autoPicture({ genreIds: [28], year: '2001' }).profile).toBe('modern');
    expect(autoPicture({ genreIds: [28], year: '' })).toEqual({ profile: 'modern', reason: '' });
    expect(autoPicture(null).profile).toBe('modern');
  });

  it('choix mémorisé sur l’appareil, Auto par défaut', () => {
    expect(pictureChoice()).toBe('auto');
    storePictureChoice('film');
    expect(pictureChoice()).toBe('film');
    expect(effectivePicture('film', { genreIds: [16], year: 1990 })).toBe('film');
    expect(effectivePicture('auto', { genreIds: [16], year: 1990 })).toBe('anime');
    localStorage.setItem('laststream.player.picture', 'n’importe quoi');
    expect(pictureChoice()).toBe('auto');
  });

  it('valeur envoyée à mpv : jamais autre chose que anime, film ou ""', () => {
    expect([mpvPicture('anime'), mpvPicture('film'), mpvPicture('modern'), mpvPicture(null)]).toEqual(['anime', 'film', '', '']);
  });
});

describe('shaders au format mpv', () => {
  it('lit les passes d’Anime4K (BIND, SAVE, WIDTH, WHEN)', () => {
    const passes = parseHooks(read('anime4k/Anime4K_Upscale_CNN_x2_S.glsl'));
    expect(passes.length).toBe(5);
    expect(passes[0]).toMatchObject({ hook: 'MAIN', binds: ['MAIN'], save: 'conv2d_tf', width: 'MAIN.w' });
    const last = passes[passes.length - 1];
    expect(last).toMatchObject({ binds: ['MAIN', 'conv2d_last_tf'], save: 'MAIN', width: 'conv2d_last_tf.w 2 *' });
    expect(last!.body).toContain('vec4 hook()');
    expect(last!.body).not.toContain('MIT License');
  });

  it('tous les fichiers embarqués se découpent en passes', () => {
    const files = [...readdirSync(SHADERS).filter((f) => f.endsWith('.glsl')), ...readdirSync(join(SHADERS, 'anime4k')).filter((f) => f.endsWith('.glsl')).map((f) => 'anime4k/' + f)];
    expect(files.length).toBeGreaterThanOrEqual(10);
    for (const f of files) {
      const passes = parseHooks(read(f));
      expect(passes.length, f).toBeGreaterThan(0);
      for (const p of passes) expect(fragmentSource(p), f).toMatch(/void main\(\) \{ ls_out = hook\(\); \}/);
    }
  });

  it('notation polonaise inverse de WIDTH et WHEN', () => {
    const size = (n: string) => ({ MAIN: { w: 720, h: 480 }, OUTPUT: { w: 1920, h: 1080 }, NATIVE: { w: 720, h: 480 } } as Record<string, { w: number; h: number }>)[n] ?? null;
    expect(evalRpn('MAIN.w 2 *', size)).toBe(1440);
    expect(evalRpn('OUTPUT.w MAIN.w / 1.200 > OUTPUT.h MAIN.h / 1.200 > *', size)).toBe(1);
    expect(evalRpn('OUTPUT.width NATIVE.width / 2.0 < !', size)).toBe(1);
    expect(() => evalRpn('MAIN.w +', size)).toThrow();
    expect(() => evalRpn('FOO.w', size)).toThrow();
  });

  it('macros mpv fournies au shader (NAME_tex, NAME_texOff, NAME_pt…)', () => {
    const src = fragmentSource(parseHooks(read('Laststream_Film_Denoise.glsl'))[0]!);
    expect(src.startsWith('#version 300 es')).toBe(true);
    expect(src).toContain('#define HOOKED_texOff(off) HOOKED_tex(v_pos + HOOKED_pt * vec2(off))');
    expect(src).toContain('uniform vec2 HOOKED_size;');
  });
});

describe('placement de l’image dans le canevas (comme object-fit)', () => {
  it('contain, cover, fill', () => {
    expect(fitRect('contain', 640, 480, 1920, 1080)).toEqual({ x: 240, y: 0, w: 1440, h: 1080 });
    expect(fitRect('cover', 640, 480, 1920, 1080)).toEqual({ x: 0, y: -180, w: 1920, h: 1440 });
    expect(fitRect('fill', 640, 480, 1920, 1080)).toEqual({ x: 0, y: 0, w: 1920, h: 1080 });
  });
});

describe('mpv : profil d’image envoyé à la coque', () => {
  function setup() {
    const sent: Array<[string, unknown]> = [];
    const handlers = new Map<string, (a: unknown) => void>();
    const ipc = { send: (e: string, a?: unknown) => sent.push([e, a]), on: (e: string, fn: (a: unknown) => void) => { handlers.set(e, fn); } };
    const engine = new MpvEngine(ipc, document.createElement('div'));
    handlers.get('mpv-prop-change')!({ name: 'mpv-version', data: 'mpv 0.39.0' });
    return { sent, engine };
  }
  const pictures = (sent: Array<[string, unknown]>) => sent.filter(([e, a]) => e === 'mpv-set-prop' && (a as unknown[])[0] === 'picture').map(([, a]) => (a as unknown[])[1]);

  it('coque qui ne connaît pas les profils : rien n’est envoyé, état indisponible', async () => {
    const { sent, engine } = setup();
    await setEnginePicture(engine, 'film');
    expect(pictures(sent)).toEqual([]);
    expect(enginePictureState(engine)).toBe('unavailable');
  });

  it('profil envoyé avant loadfile ; Comparer bascule l’image entière', async () => {
    recordPlayerCapabilities({ backends: ['mpv'], picture: true });
    const { sent, engine } = setup();
    await setEnginePicture(engine, 'anime');
    await engine.load({ url: 'http://127.0.0.1:11470/abc/1', startAt: 0, backend: 'mpv' });
    const idxPic = sent.findIndex(([e, a]) => e === 'mpv-set-prop' && (a as unknown[])[0] === 'picture');
    const idxLoad = sent.findIndex(([e, a]) => e === 'mpv-command' && (a as string[])[0] === 'loadfile');
    expect(idxPic).toBeGreaterThanOrEqual(0);
    expect(idxPic).toBeLessThan(idxLoad);
    expect(enginePictureState(engine)).toBe('on');
    setEngineSplit(engine, 1);
    setEngineSplit(engine, 0);
    setEngineSplit(engine, null);
    await setEnginePicture(engine, 'modern');
    expect(pictures(sent)).toEqual(['anime', '', 'anime', 'anime', '']);
    expect(enginePictureState(engine)).toBe('off');
  });
});

describe('panneau Réglages → Image', () => {
  const base = { source: [], rate: 1, aspect: 'contain', thumbs: true, night: false };
  it('profils, explication et Comparer quand le traitement est actif', () => {
    const html = settingsHtml({ ...base, pictureHtml: pictureHtml({ available: true, choice: 'auto', profile: 'film', state: 'on', hint: 'Auto : Film ancien (sorti en 1962).', canCompare: true }) });
    expect(html).toContain('Améliorer l’image');
    expect(html).toContain('data-act="picture" data-key="val" data-val="anime"');
    expect(html).toContain('Auto : Film ancien (sorti en 1962).');
    expect(html).toContain('data-act="picture-compare"');
  });

  it('rien si le moteur ne sait pas traiter l’image (Android natif, TV)', () => {
    const html = settingsHtml({ ...base, pictureHtml: pictureHtml({ available: false, choice: 'auto', profile: 'modern', state: 'off', hint: '', canCompare: false }) });
    expect(html).not.toContain('Améliorer l’image');
  });
});
