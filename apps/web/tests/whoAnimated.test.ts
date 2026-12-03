// Dessin animé (LAST-1719) : pas de comparaison de visages dessinés aux photos des comédiens de doublage ; le panneau
// montre les personnages et leurs voix, et « Demander à l'IA ».
import { beforeAll, describe, expect, it, vi } from 'vitest';

const prepare = vi.fn(async () => {});
const identify = vi.fn();
vi.mock('../src/faces/recognize', () => ({ prepare, FrameProtectedError: class extends Error {} }));
vi.mock('../src/faces/identify', () => ({ identify }));

const { openWho, characterName } = await import('../src/player/whoView');
const flush = async () => { for (let i = 0; i < 10; i++) await new Promise((r) => setTimeout(r, 0)); };

beforeAll(() => {
  (globalThis as Record<string, unknown>).ResizeObserver = class { observe() {} disconnect() {} };
  HTMLCanvasElement.prototype.toDataURL = () => 'data:image/jpeg;base64,AAAA';
});

const cast = [
  { id: 1, name: 'Zach Tyler Eisen', role: 'Aang (voice)', photo: 'https://img/z.jpg' },
  { id: 2, name: 'Dee Bradley Baker', role: 'Appa / Momo (voice)', photo: 'https://img/d.jpg' },
];

describe('Qui est à l’écran, dessin animé', () => {
  it('nom du personnage sans la mention de doublage', () => {
    expect(characterName('Aang (voice)')).toBe('Aang');
    expect(characterName('Katara (voix)')).toBe('Katara');
    expect(characterName('Gus Polinski')).toBe('Gus Polinski');
  });

  it('pas de recherche de visages : personnages avec leur voix, et « Demander à l’IA » sans visage désigné', async () => {
    const root = document.createElement('div');
    document.body.append(root);
    const canvas = document.createElement('canvas');
    canvas.width = 640;
    canvas.height = 360;
    const source = { grab: async () => canvas, surface: () => ({ left: 0, top: 0, width: 640, height: 360, fit: 'contain' as const }), watch: () => () => {} };
    const askAi = vi.fn(async () => ({ ok: false, intro: 'Personne.', model: 'google/gemini-4-hydrogen' }));
    openWho(root, source, Promise.resolve(cast), { animated: true, person: vi.fn(), cast: vi.fn(), closed: vi.fn(), askAi: askAi as never });
    await flush();
    expect(identify).not.toHaveBeenCalled();
    expect(prepare).not.toHaveBeenCalled();
    expect(root.querySelector('.lp-who-face')).toBeNull();
    expect(root.querySelector('.lp-who-pct')).toBeNull();
    const rows = [...root.querySelectorAll('.lp-who-castrow')].map((r) => r.textContent);
    expect(rows).toEqual(['AangVoix : Zach Tyler Eisen', 'Appa / MomoVoix : Dee Bradley Baker']);
    root.querySelector<HTMLButtonElement>('.lp-who-ask-btn')!.click();
    await flush();
    expect(askAi).toHaveBeenCalledWith({ image: 'data:image/jpeg;base64,AAAA', local: [], face: null });
  });

  it('ouverture automatique d’un dessin animé : le calque se retire sans rien montrer', async () => {
    const root = document.createElement('div');
    document.body.append(root);
    const canvas = document.createElement('canvas');
    const closed = vi.fn();
    const source = { grab: async () => canvas, surface: () => ({ left: 0, top: 0, width: 1, height: 1, fit: 'contain' as const }), watch: () => () => {} };
    openWho(root, source, cast, { animated: true, auto: true, person: vi.fn(), cast: vi.fn(), closed });
    await flush();
    expect(closed).toHaveBeenCalled();
    expect(root.querySelector('.lp-who')).toBeNull();
  });
});
