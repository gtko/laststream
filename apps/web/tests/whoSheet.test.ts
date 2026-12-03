// « Qui est à l'écran ? » : un titre de la filmographie s'ouvre en fenêtre par-dessus le film en pause (LAST-1718).
import { beforeAll, describe, expect, it, vi } from 'vitest';

vi.mock('../src/faces/recognize', () => ({ prepare: async () => {}, FrameProtectedError: class extends Error {}, photoShape: () => null }));
const alice = { id: 1, name: 'Alice', role: 'Reine', photo: 'https://img/a.jpg' };
vi.mock('../src/faces/identify', () => ({
  identify: async () => ({ found: [{}], matches: [{ box: { x: 10, y: 10, width: 50, height: 50 }, person: alice, likely: false, distance: 0.3, candidates: [{ person: alice, distance: 0.3, likeness: 100 }] }] }),
}));

const { openWho } = await import('../src/player/whoView');
const flush = async () => { for (let i = 0; i < 10; i++) await new Promise((r) => setTimeout(r, 0)); };
const work = (id: number, current = false) => ({ key: 'movie:' + id, id, type: 'movie' as const, title: 'Film ' + id, year: '2020', poster: '', posterPath: '', role: 'Rôle', current });
const detail = { name: 'Film huit', year: '2021', tagline: 'Une phrase', overview: 'Le résumé du film.', genres: ['Action', 'Drame'], minutes: 112, seasons: 0, vote: 7.46, cert: '12', poster: 'https://img/p.jpg', backdrop: 'https://img/b.jpg' };

function setup(preview = vi.fn(async () => detail)) {
  document.body.replaceChildren();
  const root = document.createElement('div');
  document.body.append(root);
  const canvas = document.createElement('canvas');
  const later = new Set<string>();
  const h = {
    person: vi.fn(), cast: vi.fn(), closed: vi.fn(), title: vi.fn(), preview,
    works: vi.fn(async () => [work(7, true), work(8)]),
    later: { has: (k: string) => later.has(k), toggle: vi.fn((w: { key: string }) => { if (later.has(w.key)) later.delete(w.key); else later.add(w.key); return later.has(w.key); }) },
  };
  const source = { grab: async () => canvas, surface: () => ({ left: 0, top: 0, width: 640, height: 360, fit: 'contain' }), watch: () => () => {} };
  const view = openWho(root, source, [alice], h);
  return { root, h, view };
}

beforeAll(() => {
  (globalThis as Record<string, unknown>).ResizeObserver = class { observe() {} disconnect() {} };
});

describe('fiche d’un titre en fenêtre sur le film', () => {
  it('s’ouvre par-dessus sans quitter le film ni le panneau, et se remplit', async () => {
    const { root, h, view } = setup();
    await flush();
    root.querySelectorAll<HTMLButtonElement>('.lp-who-work')[1].click();
    expect(h.title).not.toHaveBeenCalled();
    expect(view.open).toBe(true);
    const sheet = root.querySelector<HTMLElement>('.lp-who-sheet')!;
    expect(sheet.getAttribute('role')).toBe('dialog');
    expect(h.preview).toHaveBeenCalledWith(expect.objectContaining({ key: 'movie:8' }));
    await flush();
    expect(sheet.querySelector('.lp-who-sheet-title')!.textContent).toBe('Film huit');
    const meta = sheet.querySelector('.lp-who-sheet-meta')!.textContent!;
    expect(meta).toContain('★ 7.5');
    expect(meta).toContain('1 h 52');
    expect(meta).toContain('Action, Drame');
    expect(sheet.querySelector('.lp-who-sheet-text')!.textContent).toBe('Le résumé du film.');
    expect(root.querySelector('.lp-who-side')).not.toBeNull();
  });

  it('Retour ferme la fenêtre seulement, le focus revient au titre', async () => {
    const { root, view } = setup();
    await flush();
    const go = root.querySelectorAll<HTMLButtonElement>('.lp-who-work')[1];
    go.click();
    expect(view.key(new KeyboardEvent('keydown', { key: 'Backspace' }))).toBe(true);
    expect(root.querySelector('.lp-who-sheet')).toBeNull();
    expect(view.open).toBe(true);
    expect(document.activeElement).toBe(go);
  });

  it('les touches du lecteur ne passent pas sous la fenêtre ; les flèches vont d’un bouton à l’autre', async () => {
    const { root, view } = setup();
    await flush();
    root.querySelectorAll<HTMLButtonElement>('.lp-who-work')[1].click();
    const btns = root.querySelectorAll<HTMLButtonElement>('.lp-who-sheet button');
    expect(document.activeElement).toBe(btns[0]);
    expect(view.key(new KeyboardEvent('keydown', { key: ' ' }))).toBe(true);
    view.key(new KeyboardEvent('keydown', { key: 'ArrowRight' }));
    expect(document.activeElement).toBe(btns[1]);
  });

  it('« Voir la fiche complète » ouvre la page du titre ; « plus tard » suit la ligne de la filmographie', async () => {
    const { root, h, view } = setup();
    await flush();
    root.querySelectorAll<HTMLButtonElement>('.lp-who-work')[1].click();
    root.querySelector<HTMLButtonElement>('.lp-who-sheet-later')!.click();
    expect(h.later.toggle).toHaveBeenCalledWith(expect.objectContaining({ key: 'movie:8' }));
    expect(root.querySelectorAll<HTMLButtonElement>('.lp-who-later')[0].getAttribute('aria-pressed')).toBe('true');
    [...root.querySelectorAll<HTMLButtonElement>('.lp-who-sheet button')].find((b) => b.textContent === 'Voir la fiche complète')!.click();
    expect(h.title).toHaveBeenCalledWith('movie:8');
    expect(view.open).toBe(false);
  });

  it('fiche injoignable : message à la place du résumé, la fenêtre reste utilisable', async () => {
    const { root } = setup(vi.fn(async () => { throw new Error('x'); }));
    await flush();
    root.querySelectorAll<HTMLButtonElement>('.lp-who-work')[1].click();
    await flush();
    expect(root.querySelector('.lp-who-sheet-text')!.textContent).toBe('Impossible de charger la fiche pour l’instant.');
  });
});
