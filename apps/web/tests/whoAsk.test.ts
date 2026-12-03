// « Demander à l'IA » en pause (LAST-1733) : bouton dans le panneau, question envoyée seulement au clic, réponse en fenêtre.
import { beforeAll, describe, expect, it, vi } from 'vitest';

vi.mock('../src/faces/recognize', () => ({ prepare: async () => {}, FrameProtectedError: class extends Error {}, photoShape: () => null }));
const candy = { id: 7, name: 'John Candy', role: 'Gus Polinski', photo: 'https://img/c.jpg' };
const box = { x: 320, y: 90, width: 64, height: 80 };
vi.mock('../src/faces/identify', () => ({
  identify: async () => ({ found: [{ box }], matches: [{ box, person: candy, likely: true, distance: 0.5, candidates: [{ person: candy, distance: 0.5, likeness: 53 }], prints: [] }] }),
}));

const { openWho } = await import('../src/player/whoView');
const flush = async () => { for (let i = 0; i < 10; i++) await new Promise((r) => setTimeout(r, 0)); };

beforeAll(() => {
  (globalThis as Record<string, unknown>).ResizeObserver = class { observe() {} disconnect() {} };
  // jsdom ne sait pas encoder une image : une data URL JPEG factice suffit.
  HTMLCanvasElement.prototype.toDataURL = () => 'data:image/jpeg;base64,AAAA';
});

function open(askAi: (q: unknown) => Promise<unknown>) {
  const root = document.createElement('div');
  document.body.append(root);
  const canvas = document.createElement('canvas');
  canvas.width = 640;
  canvas.height = 360;
  const source = { grab: async () => canvas, surface: () => ({ left: 0, top: 0, width: 640, height: 360, fit: 'contain' as const }), watch: () => () => {} };
  openWho(root, source, [candy], { person: vi.fn(), cast: vi.fn(), closed: vi.fn(), askAi: askAi as never });
  return root;
}

describe('Demander à l’IA', () => {
  it('rien ne part avant le clic ; au clic, image réduite, visages vus et visage choisi, puis fiche de la réponse', async () => {
    const askAi = vi.fn(async () => ({
      ok: true, intro: 'L’appli a vu juste.', model: 'google/gemini-3.1-flash-lite',
      actor: { id: 7, name: 'John Candy', note: 'Humoriste canadien', photo: 'https://img/candy.jpg', birthday: '1950-10-31', deathday: '1994-03-04', age: 43 },
      character: { name: 'Gus Polinski', note: 'Le roi de la polka' }, otherRole: { title: 'Rasta Rockett', year: 1993 }, trivia: ['Tourné en une journée.'],
    }));
    const root = open(askAi);
    await flush();
    const btn = root.querySelector<HTMLButtonElement>('.lp-who-ask-btn')!;
    expect(btn).not.toBeNull();
    expect(root.querySelector('.lp-who-ask-note')!.textContent).toContain('Google');
    expect(askAi).not.toHaveBeenCalled();
    btn.click();
    await flush();
    expect(askAi).toHaveBeenCalledWith({ image: 'data:image/jpeg;base64,AAAA', local: [{ x: 0.5, y: 0.25, w: 0.1, h: 80 / 360, name: 'John Candy', pct: 53 }], face: { x: 0.5, y: 0.25, w: 0.1, h: 80 / 360 } });
    const sheet = root.querySelector('.lp-who-ai')!;
    expect(sheet.querySelector('.lp-who-ai-name')!.textContent).toBe('John Candy');
    expect([...sheet.querySelectorAll('.lp-who-ai-tile b')].map((b) => b.textContent)).toEqual(['Gus Polinski', 'Rasta Rockett (1993)', '1950 – 1994']);
    expect(sheet.textContent).toContain('Disparu à 43 ans');
    expect(sheet.querySelector('.lp-who-ai-trivia')!.textContent).toBe('Tourné en une journée.');
    expect(sheet.querySelector('.lp-who-ai-model')!.textContent).toContain('Gemini 3.1 Flash Lite');
  });

  it('limite du jour atteinte : message clair, la fenêtre reste fermable', async () => {
    const root = open(vi.fn(async () => { throw Object.assign(new Error('quota'), { status: 429 }); }));
    await flush();
    root.querySelector<HTMLButtonElement>('.lp-who-ask-btn')!.click();
    await flush();
    expect(root.querySelector('.lp-who-ai')!.textContent).toContain('pour aujourd’hui');
  });

  it('limite du mois atteinte : message qui renvoie au mois prochain', async () => {
    const root = open(vi.fn(async () => { throw Object.assign(new Error('quota'), { status: 429, code: 'ai_quota_month' }); }));
    await flush();
    root.querySelector<HTMLButtonElement>('.lp-who-ask-btn')!.click();
    await flush();
    expect(root.querySelector('.lp-who-ai')!.textContent).toContain('le 1er du mois prochain');
  });
});
