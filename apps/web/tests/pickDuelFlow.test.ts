// Le duel « Choisir pour moi » : pile chargée ou gardée d'un swipe, 5 tours au clic, résultat, rejouer, pile trop courte.
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ buildDeck: vi.fn() }));
vi.mock('../src/data/pick', async (orig) => ({ ...(await orig<typeof import('../src/data/pick')>()), buildDeck: h.buildDeck }));

let duel: typeof import('../src/ui/pickDuel');
let detail: HTMLElement;

const title = (i: number) => ({
  key: 'movie:' + i, type: 'movie' as const, id: i, name: 'Film ' + i, posterPath: i % 2 ? '/p' + i + '.jpg' : '', backdropPath: '/b' + i + '.jpg',
  year: '2020', overview: '', genreIds: [i % 2 ? 28 : 35, 18], vote: 7,
});
const pool = (n: number) => Array.from({ length: n }, (_, i) => title(i + 1));

beforeAll(async () => {
  const html = fs.readFileSync(path.resolve(__dirname, '../index.html'), 'utf8');
  document.body.innerHTML = html.slice(html.indexOf('<body>') + 6, html.indexOf('</body>')).replace(/<script[\s\S]*?<\/script>/g, '');
  detail = document.getElementById('detail')!;
  duel = await import('../src/ui/pickDuel');
});
afterEach(() => { vi.useRealTimers(); duel.resetDuel(); });

const pickSide = async (side: 'left' | 'right') => {
  detail.querySelector<HTMLElement>('[data-pk-side="' + side + '"]')!.click();
  await vi.advanceTimersByTimeAsync(300);
};

describe('duel', () => {
  it('cinq tours au clic, puis le titre retenu, et rejouer avec la même pile', async () => {
    vi.useFakeTimers();
    h.buildDeck.mockResolvedValueOnce(pool(14));
    await duel.showDuel();
    expect(detail.querySelector('.pk-duel-card')).toBeTruthy();
    expect(detail.textContent).toContain('Tour 1 sur 5');
    for (let i = 0; i < 5 && !detail.querySelector('.pk-result'); i += 1) await pickSide(i % 2 ? 'right' : 'left');
    expect(detail.querySelector('.pk-result')).toBeTruthy();
    expect(detail.querySelector('.pk-res-t')!.textContent).toMatch(/^Film /);
    // Retour d'une fiche : le résultat est gardé.
    await duel.showDuel();
    expect(detail.querySelector('.pk-result')).toBeTruthy();
    detail.querySelector<HTMLElement>('[data-pk-replay]')!.click();
    await vi.advanceTimersByTimeAsync(0);
    expect(detail.textContent).toContain('Tour 1 sur 5');
    expect(h.buildDeck).toHaveBeenCalledTimes(1);
  });

  it('pile gardée pendant un swipe, puis abandon au changement d’écran', async () => {
    vi.useFakeTimers();
    duel.setDuelPool(pool(4));
    await duel.showDuel();
    expect(h.buildDeck).not.toHaveBeenCalled();
    detail.querySelector<HTMLElement>('[data-pk-side="left"]')!.click();
    duel.teardownDuel();
    await vi.advanceTimersByTimeAsync(300);
    expect(detail.textContent).toContain('Tour 1 sur 3');
  });

  it('pas assez de titres : le dit et propose de changer de sélection', async () => {
    h.buildDeck.mockRejectedValueOnce(new Error('réseau'));
    await duel.showDuel();
    expect(detail.textContent).toContain('Pas assez de titres');
  });
});
