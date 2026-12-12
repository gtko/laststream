/* « Chercher une réplique » dans le lecteur : panneau, recherche dans la piste affichée et les pistes lues, saut au bon moment. */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const tracks = vi.hoisted(() => ({
  list: [] as Array<{ id: string; lang: string; url: string; origin: string; selected?: boolean }>,
  ensureExternalSubs: vi.fn(async (_force: boolean) => undefined),
}));
vi.mock('../src/player/sessionTracks', () => ({ allSubtitleTracks: () => tracks.list, ensureExternalSubs: tracks.ensureExternalSubs }));
const seekTo = vi.hoisted(() => vi.fn());
vi.mock('../src/player/sessionActions', () => ({ seekTo }));
vi.mock('../src/player/server', async (orig) => ({ ...(await orig<typeof import('../src/player/server')>()), serverAlive: async () => false }));

const { S } = await import('../src/player/sessionState');
const { isDialogOpen, refineScene, toggleDialog } = await import('../src/player/sessionDialog');
import type { PlayerSession, PlayerUI } from '../src/player/sessionTypes';

const VTT = 'WEBVTT\n\n00:00:40.000 --> 00:00:42.000\nMay the Force be with you.\n';
let panel = '';
const ui = {
  get panel() { return panel; },
  mountPanel: vi.fn((name: string) => {
    panel = name;
    document.body.replaceChildren();
    const wrap = document.createElement('div');
    wrap.className = 'lp-panel';
    document.body.append(wrap);
    return wrap;
  }),
  closePanel: vi.fn(() => { panel = ''; }),
  toast: vi.fn(),
};
const engine = { kind: 'html', paused: true, state() { return { paused: this.paused }; }, play: vi.fn() };

function session(cues: Array<{ start: number; end: number; text: string }>): PlayerSession {
  return {
    view: { index: 0 }, engine, req: { type: 'movie', id: '1', key: 'movie:1', name: 'Film' }, model: null, probeTracks: { startTime: 0 },
    subs: { native: false, nativeCues: [], cues, selectedId: cues.length ? 'fr' : null, offset: 1, shift: 0, rate: 1, external: [{ id: 'x' }] },
  } as unknown as PlayerSession;
}
const flush = () => new Promise((r) => setTimeout(r, 0));
const input = () => document.querySelector<HTMLInputElement>('[data-dlg-input]')!;
const status = () => document.querySelector('[data-dlg-status]')!.textContent;
const hits = () => Array.from(document.querySelectorAll<HTMLButtonElement>('.lp-dlg-hit'));

beforeEach(() => {
  vi.useRealTimers();
  vi.clearAllMocks();
  panel = '';
  engine.paused = true;
  S.ui = ui as unknown as PlayerUI;
  tracks.list = [{ id: 'fr', lang: 'fr', url: 'https://subs.example/fr.vtt', origin: 'external', selected: true }];
});

describe('chercher une réplique', () => {
  it('cherche dans la piste affichée, va à la réplique et relance la lecture', async () => {
    S.P = session([{ start: 10, end: 12, text: 'Luke, je suis ton père.' }]);
    toggleDialog();
    expect(isDialogOpen()).toBe(true);
    await flush();
    expect(status()).toContain('Tape une réplique');
    input().value = 'ton pere';
    document.querySelector('[data-dlg-form]')!.dispatchEvent(new Event('submit', { cancelable: true }));
    await vi.waitFor(() => expect(hits()).toHaveLength(1));
    expect(document.activeElement).toBe(hits()[0]);
    hits()[0]!.click();
    await vi.waitFor(() => expect(seekTo).toHaveBeenCalledWith(9.5));
    expect(ui.closePanel).toHaveBeenCalled();
    expect(engine.play).toHaveBeenCalled();
    expect(ui.toast).toHaveBeenCalled();
    toggleDialog();
    toggleDialog();
    expect(ui.closePanel).toHaveBeenCalledTimes(2);
  });

  it('sans piste affichée, lit une piste pour l’occasion ; clavier entre la saisie et les résultats', async () => {
    tracks.list = [{ id: 'en', lang: 'en', url: 'https://subs.example/en.vtt', origin: 'external' }];
    vi.stubGlobal('fetch', vi.fn(async () => new Response(VTT)));
    S.P = session([]);
    toggleDialog();
    await vi.waitFor(() => expect(status()).toContain('Tape une réplique'));
    vi.useFakeTimers();
    input().value = 'force';
    input().dispatchEvent(new Event('input'));
    await vi.advanceTimersByTimeAsync(200);
    vi.useRealTimers();
    await vi.waitFor(() => expect(hits()).toHaveLength(1));
    input().dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    expect(document.activeElement).toBe(hits()[0]);
    hits()[0]!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true }));
    expect(document.activeElement).toBe(input());
    input().value = 'introuvable zzz';
    document.querySelector('[data-dlg-form]')!.dispatchEvent(new Event('submit', { cancelable: true }));
    await vi.waitFor(() => expect(status()).toContain('Aucune réplique trouvée'));
    input().value = '';
    document.querySelector('[data-dlg-form]')!.dispatchEvent(new Event('submit', { cancelable: true }));
    await vi.waitFor(() => expect(status()).toContain('Tape une réplique'));
    vi.unstubAllGlobals();
  });

  it('aucun sous-titre lisible : la recherche le dit', async () => {
    tracks.list = [{ id: 'en', lang: 'en', url: 'https://subs.example/en.vtt', origin: 'external' }];
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('réseau'); }));
    S.P = session([]);
    toggleDialog();
    await vi.waitFor(() => expect(status()).toContain('Aucun sous-titre lisible'));
    vi.unstubAllGlobals();
  });
});

describe('scène culte : recalage sur la copie lue', () => {
  const scene = { lines: ['I am your father.', 'Je suis ton père.'], at: 6130, before: 25, after: 35 };
  const withScene = (cues: Array<{ start: number; end: number; text: string }>, extra: Record<string, unknown> = {}): PlayerSession =>
    Object.assign(session(cues), { stopAt: 6165, stopFrom: 6105, clipArmed: true, launchOpts: { scene }, ...extra });

  it('réplique retrouvée ailleurs dans la piste lue : début et fin de scène recalés, saut au nouveau début', async () => {
    const p = withScene([{ start: 5879, end: 5881, text: 'No. I am your father.' }]);
    S.P = p;
    await refineScene(p);
    // Piste affichée calée avec offset 1 : moment 5880.
    expect(p.stopFrom).toBe(5855);
    expect(p.stopAt).toBe(5915);
    expect(p.clipArmed).toBe(false);
    expect(seekTo).toHaveBeenCalledWith(5855);
  });

  it('même moment, réplique absente, trop loin, pas de scène ou scène déjà finie : rien ne bouge', async () => {
    for (const p of [
      withScene([{ start: 6129, end: 6131, text: 'No. I am your father.' }]),
      withScene([{ start: 10, end: 12, text: 'Bonjour.' }]),
      withScene([{ start: 100, end: 102, text: 'No. I am your father.' }]),
      withScene([{ start: 5879, end: 5881, text: 'No. I am your father.' }], { launchOpts: {} }),
      withScene([{ start: 5879, end: 5881, text: 'No. I am your father.' }], { stopAt: undefined }),
    ]) {
      S.P = p;
      const before = p.stopFrom;
      await refineScene(p);
      expect(p.stopFrom).toBe(before);
    }
    expect(seekTo).not.toHaveBeenCalled();
  });
});

describe('scène culte : moment inconnu, recherche dans toute la copie lue', () => {
  const blind = { lines: ['I am your father.', 'Je suis ton père.'], at: null, before: 25, after: 35 };
  const searching = (cues: Array<{ start: number; end: number; text: string }>, scene: Record<string, unknown> = blind): PlayerSession =>
    Object.assign(session(cues), { stopAt: 86400, stopFrom: 0, clipArmed: true, launchOpts: { scene } });

  it('réplique retrouvée : saut à la scène, arrêt à sa fin ; « depuis la scène » : pas d’arrêt', async () => {
    const p = searching([{ start: 4999, end: 5001, text: 'No. I am your father.' }]);
    S.P = p;
    await refineScene(p);
    expect(p.stopFrom).toBe(4975);
    expect(p.stopAt).toBe(5035);
    expect(seekTo).toHaveBeenLastCalledWith(4975);
    expect(ui.toast).toHaveBeenLastCalledWith('Réplique retrouvée dans cette copie.', 3000);
    const q = searching([{ start: 4999, end: 5001, text: 'No. I am your father.' }], { ...blind, open: true });
    S.P = q;
    await refineScene(q);
    expect(q.stopAt).toBeUndefined();
    expect(seekTo).toHaveBeenLastCalledWith(4975);
  });

  it('réplique absente de la copie : le film continue depuis le début, avec un message', async () => {
    vi.useFakeTimers();
    const p = searching([{ start: 10, end: 12, text: 'Bonjour.' }]);
    S.P = p;
    const done = refineScene(p);
    await vi.runAllTimersAsync();
    await done;
    expect(p.stopAt).toBeUndefined();
    expect(seekTo).not.toHaveBeenCalled();
    expect(ui.toast).toHaveBeenLastCalledWith('Réplique introuvable dans cette copie : le film continue depuis le début.', 6000);
    vi.useRealTimers();
  });
});
