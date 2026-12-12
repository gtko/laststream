// « Garder ou passer » : pile seule (votes clavier, glisser, bande-annonce, fin de pile, duel), erreur puis réessai,
// séance du foyer (rejoindre, match, sondage, séance fermée, nouvelle pile).
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  buildDeck: vi.fn(), getPick: vi.fn(), joinPick: vi.fn(), openPick: vi.fn(), votePick: vi.fn(), endPick: vi.fn(),
  getDetail: vi.fn(), profileId: vi.fn(() => ''), guard: vi.fn(), sound: vi.fn(), signal: vi.fn(),
}));
vi.mock('../src/data/pick', async (orig) => ({
  ...(await orig<typeof import('../src/data/pick')>()),
  buildDeck: h.buildDeck, getPick: h.getPick, joinPick: h.joinPick, openPick: h.openPick, votePick: h.votePick, endPick: h.endPick,
}));
vi.mock('../src/ui/catalog', async (orig) => ({ ...(await orig<typeof import('../src/ui/catalog')>()), getDetail: h.getDetail }));
vi.mock('../src/ui/pickSel', async (orig) => ({ ...(await orig<typeof import('../src/ui/pickSel')>()), profileId: h.profileId }));
vi.mock('../src/ui/trailerFallback', async (orig) => ({ ...(await orig<typeof import('../src/ui/trailerFallback')>()), guardAmbient: h.guard }));
vi.mock('../src/ui/preview', async (orig) => ({ ...(await orig<typeof import('../src/ui/preview')>()), setPreviewSound: h.sound }));
vi.mock('../src/data/recoApi', async (orig) => ({ ...(await orig<typeof import('../src/data/recoApi')>()), recoSignal: h.signal }));
vi.mock('../src/player/playerState', async (orig) => ({ ...(await orig<typeof import('../src/player/playerState')>()), trailersAllowed: () => true }));

let sw: typeof import('../src/ui/pickSwipe');
let detail: HTMLElement;

const title = (i: number) => ({
  key: 'movie:' + i, type: 'movie' as const, id: i, name: 'Film ' + i, posterPath: i % 2 ? '/p' + i + '.jpg' : '', backdropPath: i === 2 ? '' : '/b' + i + '.jpg',
  year: '2020', overview: i === 1 ? '' : 'Résumé ' + i, genreIds: [28, 18], vote: 7.2,
});
const deck = (n: number) => Array.from({ length: n }, (_, i) => title(i + 1));
const card = (i: number) => ({ k: 'movie:' + i, n: 'Film ' + i, p: '/p' + i + '.jpg', b: '/b' + i + '.jpg', y: '2020' });
const member = (id: string, voted: number) => ({ id, name: id === 'p1' ? 'Léa' : 'Tom', avatar: null, avatarColor: null, voted });
const session = (o: Record<string, unknown> = {}) => ({
  id: 's1', createdBy: 'p1', filters: { media: 'movie', mood: 'light' }, deck: [card(1), card(2), card(3)], createdAt: '', expiresAt: '',
  members: [member('p1', 0)], joined: true, mine: {}, matches: [], near: [], ...o,
});

const q = <T extends HTMLElement = HTMLElement>(s: string) => detail.querySelector<T>(s);
const click = async (s: string) => { q(s)!.click(); await vi.advanceTimersByTimeAsync(300); };
const key = async (k: string, target: Element = q('[data-pk-card]')!) => {
  target.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true }));
  await vi.advanceTimersByTimeAsync(300);
};
const pointer = (el: HTMLElement, type: string, x: number, button = 0) => {
  const e = new MouseEvent(type, { bubbles: true, clientX: x, button });
  Object.defineProperty(e, 'pointerId', { value: 1 });
  el.dispatchEvent(e);
};

beforeAll(async () => {
  const html = fs.readFileSync(path.resolve(__dirname, '../index.html'), 'utf8');
  document.body.innerHTML = html.slice(html.indexOf('<body>') + 6, html.indexOf('</body>')).replace(/<script[\s\S]*?<\/script>/g, '');
  detail = document.getElementById('detail')!;
  detail.hidden = false;
  sw = await import('../src/ui/pickSwipe');
});
afterEach(() => {
  sw.teardownSwipe();
  sw.resetSwipe();
  vi.clearAllMocks();
  h.profileId.mockReturnValue('');
  vi.useRealTimers();
});

describe('swipe seul', () => {
  it('bande-annonce, votes au clavier et au glisser, fiche, puis duel et nouvelle pile', async () => {
    vi.useFakeTimers();
    h.buildDeck.mockResolvedValue(deck(4));
    h.getDetail.mockImplementation(async (it: { id: number }) => (it.id === 1
      ? { genres: ['Action', 'Drame'], runtime: '1 h 50', vote: '7,5', overview: 'Vrai résumé', trailer: 'yt1', trailerVO: true }
      : null));
    h.guard.mockReturnValue(() => {});
    await sw.showSwipe(false);
    expect(q('.pk-sw-title')!.textContent).toBe('Garder ou passer');
    expect(q('#pk-count')!.textContent).toContain('1');
    expect(q('[data-pk-card] [data-pk-meta]')!.textContent).toContain('Action');
    expect(q('[data-pk-card] [data-pk-ov]')!.textContent).toBe('Vrai résumé');
    await vi.advanceTimersByTimeAsync(700);
    const iframe = q<HTMLIFrameElement>('[data-pk-vid] iframe')!;
    expect(iframe).toBeTruthy();
    const opts = h.guard.mock.calls[0]![3];
    expect(opts.srcFor('yt2')).toContain('yt2');
    iframe.dispatchEvent(new Event('load'));
    expect(h.sound).toHaveBeenCalledWith(iframe, false, true);
    opts.onReveal();
    expect(q('[data-pk-sound]')!.hidden).toBe(false);
    await click('[data-pk-sound]');
    expect(h.sound).toHaveBeenLastCalledWith(iframe, true, true);
    opts.onSwap({ vo: false });
    opts.onReload();
    expect(h.sound).toHaveBeenLastCalledWith(iframe, true, false);
    opts.onExhausted();
    expect(q('[data-pk-vid] iframe')).toBeNull();

    // OK sur la carte : la fiche.
    await key('Enter');
    expect(location.hash).toContain('1');
    // ▶ garder, ◀ passer.
    await key('ArrowRight');
    expect(h.signal).toHaveBeenCalledWith('swipe_yes', 'movie:1');
    expect(q('#pk-kept')!.textContent).toContain('Film 1');
    await key('ArrowLeft');
    expect(h.signal).toHaveBeenCalledWith('swipe_no', 'movie:2');
    // Glisser à droite : gardé ; un petit glisser revient en place.
    const c = q('[data-pk-card]')!;
    c.setPointerCapture = vi.fn();
    pointer(c, 'pointerdown', 100);
    pointer(c, 'pointermove', 130);
    pointer(c, 'pointerup', 130);
    expect(c.style.transform).toBe('');
    pointer(c, 'pointerdown', 100, 2);
    pointer(c, 'pointerdown', 100);
    pointer(c, 'pointermove', 250);
    expect(c.classList.contains('is-keep')).toBe(true);
    pointer(c, 'pointerup', 250);
    await vi.advanceTimersByTimeAsync(300);
    expect(q('#pk-kept')!.textContent).toContain('Film 3');
    expect(q('[data-pk-duel]')).toBeTruthy();
    await click('[data-pk-vote="0"]');
    // Fin de pile : deux gardés, on les départage.
    expect(q('.pk-end h2')!.textContent).toContain('2');
    expect(q('#pk-acts')!.hidden).toBe(true);
    await click('.pk-end [data-pk-duel]');
    expect(location.hash).toBe('#/choisir/duel');
    // Retour sur l'écran : la partie est gardée, puis une nouvelle pile.
    sw.teardownSwipe();
    await sw.showSwipe(false);
    expect(h.buildDeck).toHaveBeenCalledTimes(1);
    await click('[data-pk-again]');
    expect(h.buildDeck).toHaveBeenCalledTimes(2);
    expect(q('[data-pk-card]')).toBeTruthy();
  });

  it('un seul gardé : sa fiche ; aucun : une autre pile', async () => {
    vi.useFakeTimers();
    h.buildDeck.mockResolvedValue(deck(2));
    h.getDetail.mockResolvedValue(null);
    await sw.showSwipe(false);
    await click('[data-pk-vote="1"]');
    await click('[data-pk-info]');
    await click('[data-pk-vote="0"]');
    expect(q('.pk-end a.btn-primary')!.getAttribute('href')).toContain('1');
    await click('[data-pk-again]');
    await click('[data-pk-vote="0"]');
    await click('[data-pk-vote="0"]');
    expect(q('.pk-end h2')!.textContent).toBe('Rien ne t’a plu ?');
    // Touches ignorées en fin de pile ou avec un modificateur.
    await key('ArrowRight', q('.pk-end button')!);
    detail.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', ctrlKey: true }));
  });

  it('pile impossible à préparer : message, puis réessai', async () => {
    vi.useFakeTimers();
    h.buildDeck.mockRejectedValueOnce(Object.assign(new Error('off'), { code: 'network' })).mockResolvedValueOnce(deck(2));
    h.getDetail.mockResolvedValue(null);
    await sw.showSwipe(false);
    expect(q('[role="alert"]')!.textContent).toContain('La pile n’a pas pu être préparée.');
    q('[data-pk-retry]')!.click();
    await vi.advanceTimersByTimeAsync(0);
    expect(q('[data-pk-card]')).toBeTruthy();
  });
});

describe('à plusieurs', () => {
  it('sans profil serveur : retour au choix', async () => {
    await sw.showSwipe(true);
    expect(location.hash).toBe('#/choisir');
  });

  it('rejoindre la séance, voter, match, sondage, puis séance fermée', async () => {
    vi.useFakeTimers();
    h.profileId.mockReturnValue('p1');
    h.getDetail.mockResolvedValue(null);
    h.getPick.mockResolvedValueOnce(session({ joined: false }));
    h.joinPick.mockResolvedValueOnce(session());
    await sw.showSwipe(true);
    expect(h.joinPick).toHaveBeenCalledWith('p1', 's1');
    expect(q('.pk-sw-title')!.textContent).toBe('À plusieurs');
    expect(q('#pk-invite')).toBeTruthy();
    expect(q('#pk-members')!.textContent).toContain('Léa');
    h.votePick.mockResolvedValueOnce(session({ members: [member('p1', 1), member('p2', 1)], matches: ['movie:1'], mine: { 'movie:1': 1 } }));
    await key('ArrowRight');
    expect(h.votePick).toHaveBeenCalledWith('p1', 's1', [{ k: 'movie:1', v: 1 }]);
    expect(q('#pk-match')!.hidden).toBe(false);
    expect(q('#pk-match')!.textContent).toContain('Léa, Tom');
    expect(q('#pk-invite')).toBeNull();
    expect(q('#pk-kept')!.textContent).toContain('Vos matchs');
    await key('Escape', q('#pk-match a')!);
    expect(q('#pk-match')!.hidden).toBe(true);
    // Sondage : un « presque », puis un nouveau match fermé au bouton.
    h.getPick.mockResolvedValueOnce(session({ members: [member('p1', 1), member('p2', 2)], matches: ['movie:1', 'movie:2'], near: ['movie:3'] }));
    await vi.advanceTimersByTimeAsync(3000);
    expect(q('#pk-kept')!.textContent).toContain('Presque');
    await click('[data-pk-match-close]');
    // Vote refusé : la séance n'existe plus.
    h.votePick.mockRejectedValueOnce(Object.assign(new Error('gone'), { status: 404 }));
    await click('[data-pk-vote="0"]');
    expect(q('.pk-end h2')!.textContent).toBe('La séance est terminée');
  });

  it('pas de séance : une pile neuve est ouverte, fin de pile puis nouvelle pile', async () => {
    vi.useFakeTimers();
    h.profileId.mockReturnValue('p1');
    h.getDetail.mockResolvedValue(null);
    h.buildDeck.mockResolvedValue(deck(2));
    h.getPick.mockResolvedValueOnce(null);
    h.openPick.mockResolvedValueOnce(session({ deck: [card(1)], members: [member('p1', 0), member('p2', 0)] }));
    await sw.showSwipe(true);
    expect(h.openPick).toHaveBeenCalled();
    h.votePick.mockResolvedValueOnce(session({ deck: [card(1)], members: [member('p1', 1), member('p2', 0)], mine: { 'movie:1': 0 } }));
    await click('[data-pk-vote="0"]');
    expect(q('.pk-end p')!.textContent).toContain('au fur et à mesure');
    // Sondage : quelqu'un a ouvert une autre séance.
    h.getPick.mockResolvedValueOnce(session({ id: 's2' }));
    await vi.advanceTimersByTimeAsync(3000);
    expect(q('.pk-end h2')!.textContent).toBe('La séance est terminée');
  });

  it('nouvelle pile et fin de séance depuis l’écran', async () => {
    vi.useFakeTimers();
    h.profileId.mockReturnValue('p1');
    h.getDetail.mockResolvedValue(null);
    h.endPick.mockResolvedValue(undefined);
    h.getPick.mockResolvedValue(session({ deck: [card(1)], members: [member('p1', 1)], mine: { 'movie:1': 1 } }));
    await sw.showSwipe(true);
    expect(q('.pk-end p')!.textContent).toBe('Tout le monde a fini.');
    await click('[data-pk-newsession]');
    expect(h.endPick).toHaveBeenCalledWith('p1', 's1');
    expect(q('[data-pk-end]')).toBeTruthy();
    await click('[data-pk-end]');
    expect(location.hash).toBe('#/choisir');
  });
});
