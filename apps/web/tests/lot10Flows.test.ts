// Lot 10 de la migration TypeScript de ui/ : notes en étoiles (invite, clic, retour arrière, tuiles, menu contextuel) et
// teinte de l'interface qui suit la fiche ou la diapositive de l'accueil.
import fs from 'node:fs';
import path from 'node:path';
import { beforeAll, describe, expect, it, vi } from 'vitest';

type CtxItem = { id: string; run: () => void };
let state: {
  model: unknown; kind: string; inDetail: boolean; ficheKey: string;
  byKey: Map<string, unknown>; ctxExtras: ((t: { kind: string; key: string }) => CtxItem[])[];
};

beforeAll(async () => {
  const html = fs.readFileSync(path.resolve(__dirname, '../index.html'), 'utf8');
  document.body.innerHTML = html.slice(html.indexOf('<body>') + 6, html.indexOf('</body>')).replace(/<script[\s\S]*?<\/script>/g, '');
  ({ state } = await import('../src/ui/state.js') as unknown as { state: typeof state });
});

const settle = () => new Promise((r) => setTimeout(r, 0));
const frame = () => new Promise((r) => requestAnimationFrame(() => r(undefined)));

describe('notes en étoiles', () => {
  it('invite, note refusée par le serveur, étoile sur la tuile, menu « Noter… »', async () => {
    const { LocalUserStore, setUserStore } = await import('../src/data/userStore');
    const store = new LocalUserStore();
    let rating: number | null = null;
    vi.spyOn(store, 'isWatched').mockReturnValue(true);
    vi.spyOn(store, 'getRating').mockImplementation(() => rating);
    const setRating = vi.spyOn(store, 'setRating').mockImplementation(async (_m, r) => { rating = r; return false; });
    setUserStore(store);
    const { showRatePrompt, paintTileRatings } = await import('../src/ui/rate');
    state.byKey.set('movie:5', { key: 'movie:5', name: 'Dune', year: '2021' });
    state.model = { key: 'movie:5', name: 'Dune', year: '2021' };
    const detail = document.getElementById('detail') as HTMLElement;
    detail.innerHTML = '<div id="f-rate"></div>';

    showRatePrompt('movie:5');
    const pop = document.querySelector('.rate-pop') as HTMLElement;
    expect(pop.textContent).toContain('Dune');
    (pop.querySelector('[data-rate="3.5"]') as HTMLElement).click();
    await settle();
    expect(setRating).toHaveBeenCalledWith({ type: 'movie', id: 5, title: 'Dune', year: '2021' }, 3.5);
    expect(detail.querySelector('#f-rate .stars')).not.toBeNull();
    expect(document.getElementById('toast')?.textContent).toContain('note annulée');

    rating = 4;
    state.kind = 'library';
    const grid = document.createElement('div');
    grid.id = 'lib-grid';
    grid.innerHTML = '<div data-tile="movie:5"><div class="card-media"></div></div>';
    document.body.appendChild(grid);
    paintTileRatings(document);
    expect(grid.querySelector('.t-rating')?.textContent).toContain('4');
    grid.remove();
    state.kind = '';

    const items = state.ctxExtras.flatMap((fn) => fn({ kind: 'title', key: 'movie:5' }));
    const item = items.find((i) => i.id === 'rate') as CtxItem;
    item.run();
    expect(document.querySelector('.rate-pop')).not.toBeNull();
    vi.restoreAllMocks();
  });

  it('télécommande : un seul curseur, ← → pour l’aperçu, OK pour valider, sortie sans valider = note d’avant', async () => {
    const { LocalUserStore, setUserStore } = await import('../src/data/userStore');
    const store = new LocalUserStore();
    let rating: number | null = 3;
    vi.spyOn(store, 'isWatched').mockReturnValue(true);
    vi.spyOn(store, 'getRating').mockImplementation(() => rating);
    const setRating = vi.spyOn(store, 'setRating').mockImplementation(async (_m, r) => { rating = r; return true; });
    setUserStore(store);
    const { ficheRateHTML } = await import('../src/ui/rate');
    document.documentElement.dataset.device = 'tv';
    try {
      state.model = { key: 'movie:7', name: 'Alien', year: '1979' };
      const detail = document.getElementById('detail') as HTMLElement;
      detail.hidden = false;
      detail.innerHTML = '<div class="f-rate" id="f-rate">' + ficheRateHTML({ key: 'movie:7' }) + '</div>';
      const box = () => detail.querySelector<HTMLElement>('#f-rate [data-stars]')!;
      expect(box().getAttribute('role')).toBe('slider');
      expect(box().tabIndex).toBe(0);
      box().focus();
      expect(document.activeElement).toBe(box());
      const press = (key: string) => { const e = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }); box().dispatchEvent(e); return e; };
      expect(press('ArrowRight').defaultPrevented).toBe(true); // la navigation spatiale ne bouge pas
      expect(box().getAttribute('aria-valuenow')).toBe('3.5');
      expect(detail.querySelector('.f-rate-value')!.textContent).toContain('OK');
      expect(detail.querySelectorAll('.star.is-full').length).toBe(3);
      expect(detail.querySelectorAll('.star.is-half').length).toBe(1);
      for (let i = 0; i < 4; i++) press('ArrowRight');
      expect(box().getAttribute('aria-valuenow')).toBe('5'); // borné à 5
      press('Enter');
      await settle();
      expect(setRating).toHaveBeenCalledWith(expect.objectContaining({ id: 7 }), 5);
      expect(document.activeElement).toBe(box()); // le focus suit le nouveau rendu
      press('Enter'); // même note : rien (OK ne retire pas la note)
      expect(setRating).toHaveBeenCalledTimes(1);
      press('ArrowLeft');
      box().blur();
      expect(box().getAttribute('aria-valuenow')).toBe('5');
      expect(detail.querySelector('.f-rate-value')!.textContent).toBe('5,0 / 5');
      // Rien de noté : ← n'est pas prise (sortie vers le menu).
      rating = null;
      detail.innerHTML = '<div class="f-rate" id="f-rate">' + ficheRateHTML({ key: 'movie:7' }) + '</div>';
      box().focus();
      expect(press('ArrowLeft').defaultPrevented).toBe(false);
      press('Enter');
      expect(setRating).toHaveBeenCalledTimes(1);
    } finally {
      delete document.documentElement.dataset.device;
      vi.restoreAllMocks();
    }
  });
});

describe('teinte de l’interface', () => {
  it('suit la fiche ouverte, puis la diapositive courante de l’accueil', async () => {
    const { warmTint } = await import('../src/ui/tint');
    state.byKey.set('movie:7', { key: 'movie:7', backdrop: 'https://image.tmdb.org/t/p/original/x.jpg' });
    warmTint('movie:7');
    warmTint('movie:7');
    const detail = document.getElementById('detail') as HTMLElement;
    state.inDetail = true;
    state.kind = 'fiche';
    state.ficheKey = 'movie:7';
    detail.innerHTML = '<div class="fiche"><div class="f-bg"><img src="https://image.tmdb.org/t/p/w1280/x.jpg"></div></div>';
    await settle();
    await frame();
    state.inDetail = false;
    const app = document.getElementById('app') as HTMLElement;
    app.innerHTML = '<div class="hero-slide" data-slide-key="movie:7"></div>';
    await frame();
    (app.querySelector('.hero-slide') as HTMLElement).classList.add('is-current');
    await settle();
    await frame();
    expect(document.documentElement.classList.contains('is-tinted')).toBe(false);
  });
});
