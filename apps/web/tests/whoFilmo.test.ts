// « Qui est à l'écran ? » : la filmographie s'affiche dans le panneau, sans quitter le film (LAST-1706).
import { beforeAll, describe, expect, it, vi } from 'vitest';

vi.mock('../src/faces/recognize', () => ({ prepare: async () => {}, FrameProtectedError: class extends Error {}, photoShape: () => null }));
const alice = { id: 1, name: 'Alice', role: 'Reine', photo: 'https://img/a.jpg' };
const bob = { id: 2, name: 'Bob', role: 'Roi', photo: 'https://img/b.jpg' };
const face = (x: number, person: typeof alice) => ({ box: { x, y: 10, width: 50, height: 50 }, person, likely: false, distance: 0.3, candidates: [{ person, distance: 0.3, likeness: 100 }] });
vi.mock('../src/faces/identify', () => ({
  identify: async () => ({ found: [{}, {}], matches: [face(10, alice), face(300, bob)] }),
}));

const { openWho } = await import('../src/player/whoView');
const flush = async () => { for (let i = 0; i < 10; i++) await new Promise((r) => setTimeout(r, 0)); };

const work = (id: number, current = false) => ({ key: 'movie:' + id, id, type: 'movie' as const, title: 'Film ' + id, year: '2020', poster: '', posterPath: '', role: 'Rôle', current });

function setup() {
  document.body.replaceChildren();
  const root = document.createElement('div');
  document.body.append(root);
  const canvas = document.createElement('canvas');
  canvas.width = 640;
  canvas.height = 360;
  const later = new Set<string>();
  const h = {
    person: vi.fn(),
    cast: vi.fn(),
    closed: vi.fn(),
    title: vi.fn(),
    works: vi.fn(async (p: { id: number | string }) => (p.id === 1 ? [work(7, true), work(8), work(9)] : [work(20)])),
    later: { has: (k: string) => later.has(k), toggle: vi.fn((w: { key: string }) => { if (later.has(w.key)) later.delete(w.key); else later.add(w.key); return later.has(w.key); }) },
  };
  const source = {
    grab: async () => canvas,
    surface: () => ({ left: 0, top: 0, width: 640, height: 360, fit: 'contain' }),
    watch: () => () => {},
  };
  const view = openWho(root, source, [alice, bob], h);
  return { root, h, view };
}

beforeAll(() => {
  (globalThis as Record<string, unknown>).ResizeObserver = class { observe() {} disconnect() {} };
});

describe('filmographie dans le panneau', () => {
  it('s’affiche d’emblée sous l’acteur, titre en cours marqué, sans quitter le film', async () => {
    const { root, h } = setup();
    await flush();
    expect(h.works).toHaveBeenCalledTimes(1);
    const rows = root.querySelectorAll('.lp-who-work-row');
    expect(rows.length).toBe(3);
    expect(rows[0].classList.contains('is-current')).toBe(true);
    expect(rows[0].querySelector('.lp-who-later')).toBeNull(); // pas « plus tard » pour le titre qu'on regarde
    expect(h.person).not.toHaveBeenCalled();
  });

  it('« plus tard » bascule sans fermer le calque', async () => {
    const { root, h, view } = setup();
    await flush();
    const lb = root.querySelector<HTMLButtonElement>('.lp-who-later')!;
    lb.click();
    expect(h.later.toggle).toHaveBeenCalledWith(expect.objectContaining({ key: 'movie:8' }));
    expect(lb.getAttribute('aria-pressed')).toBe('true');
    expect(view.open).toBe(true);
  });

  it('survol d’un autre visage : le panneau montre cet acteur et sa filmographie', async () => {
    const { root, h } = setup();
    await flush();
    const boxes = root.querySelectorAll<HTMLButtonElement>('.lp-who-face');
    boxes[1].dispatchEvent(new MouseEvent('mouseenter'));
    await flush();
    expect(root.querySelector('.lp-who-card .lp-who-name')!.textContent).toBe('Bob');
    expect(boxes[1].classList.contains('is-sel')).toBe(true);
    expect(root.querySelectorAll('.lp-who-face')[1]).toBe(boxes[1]); // cadres pas redessinés sous la souris
    expect(h.works).toHaveBeenCalledTimes(2);
    expect(root.querySelectorAll('.lp-who-work-row').length).toBe(1);
  });

  it('télécommande : droite vers « plus tard », bas reste dans la colonne, OK sur un titre ouvre sa fiche', async () => {
    const { root, h, view } = setup();
    await flush();
    const works = root.querySelectorAll<HTMLButtonElement>('.lp-who-work');
    works[1].focus();
    expect(view.key(new KeyboardEvent('keydown', { key: 'ArrowRight' }))).toBe(true);
    expect(document.activeElement).toBe(works[1].parentElement!.querySelector('.lp-who-later'));
    view.key(new KeyboardEvent('keydown', { key: 'ArrowDown' }));
    expect(document.activeElement).toBe(works[2].parentElement!.querySelector('.lp-who-later'));
    view.key(new KeyboardEvent('keydown', { key: 'ArrowLeft' }));
    expect(document.activeElement).toBe(works[2]);
    works[2].click();
    expect(h.title).toHaveBeenCalledWith('movie:9');
    expect(view.open).toBe(false);
  });
});

describe('« Voir tout le casting » dans le panneau', () => {
  const castBtn = (root: HTMLElement) => [...root.querySelectorAll<HTMLButtonElement>('.lp-who-foot button')].find((b) => b.textContent === 'Voir tout le casting')!;

  it('liste le casting à la place des visages, filmographie de l’acteur survolé à côté, sans quitter le film', async () => {
    const { root, h, view } = setup();
    await flush();
    castBtn(root).click();
    await flush();
    const rows = root.querySelectorAll<HTMLButtonElement>('.lp-who-castrow');
    expect([...rows].map((r) => r.querySelector('b')!.textContent)).toEqual(['Alice', 'Bob']);
    expect(h.cast).not.toHaveBeenCalled();
    rows[1].dispatchEvent(new MouseEvent('mouseenter'));
    await flush();
    const fly = root.querySelector<HTMLElement>('.lp-who-fly')!;
    expect(fly.hidden).toBe(false);
    expect(fly.querySelector('.lp-who-name')!.textContent).toBe('Bob');
    expect(fly.querySelectorAll('.lp-who-work-row').length).toBe(1);
    expect(view.open).toBe(true);
  });

  it('télécommande : droite entre dans la filmographie, Retour revient à la liste puis aux visages', async () => {
    const { root, view } = setup();
    await flush();
    castBtn(root).click();
    await flush();
    const row = root.querySelectorAll<HTMLButtonElement>('.lp-who-castrow')[0];
    row.focus();
    await flush();
    view.key(new KeyboardEvent('keydown', { key: 'ArrowRight' }));
    expect(document.activeElement!.classList.contains('lp-who-work')).toBe(true);
    expect(root.querySelector('.lp-who-fly')!.contains(document.activeElement)).toBe(true);
    view.key(new KeyboardEvent('keydown', { key: 'Backspace' }));
    expect(document.activeElement).toBe(row);
    view.key(new KeyboardEvent('keydown', { key: 'Backspace' }));
    expect(root.querySelector('.lp-who-castrow')).toBeNull();
    expect(root.querySelector('.lp-who-card .lp-who-name')!.textContent).toBe('Alice');
    expect(view.open).toBe(true);
  });
});
