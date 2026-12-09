/* Chapitres automatiques : réglage, chargement à la demande du module et touches de scène suivante / précédente. */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const chapters = { tick: vi.fn(), clear: vi.fn(), jump: vi.fn(() => true), flush: vi.fn() };
vi.mock('../src/player/sessionChapters', () => chapters);

const { S } = await import('../src/player/sessionState');
const { chapterKey, chaptersFlush, chaptersOn, chaptersTick, toggleChapters } = await import('../src/player/chapterHub');
import type { PlayerSession, PlayerUI } from '../src/player/sessionTypes';

const ui = { refreshPanel: vi.fn(), toast: vi.fn() };
const p = {} as PlayerSession;

beforeEach(() => {
  localStorage.clear();
  vi.clearAllMocks();
  S.ui = ui as unknown as PlayerUI;
  S.P = p;
});

describe('chapitres automatiques', () => {
  it('sans module chargé : une touche le dit, la fermeture ne fait rien', () => {
    chapterKey(1);
    expect(ui.toast).toHaveBeenCalledWith('Pas encore de chapitres pour cette vidéo');
    chaptersFlush(p);
    expect(chapters.flush).not.toHaveBeenCalled();
  });

  it('charge le module à la première lecture qui a une durée, puis lui passe les relevés', async () => {
    chaptersTick(p, { time: 0, duration: 0 });
    chaptersTick(p, { time: 0, duration: 120 });
    await vi.waitFor(() => { chaptersTick(p, { time: 0, duration: 120 }); expect(chapters.tick).toHaveBeenCalledWith(p, { time: 0, duration: 120 }); });
    chapterKey(-1);
    expect(chapters.jump).toHaveBeenCalledWith(p, -1);
    expect(ui.toast).not.toHaveBeenCalled();
    chapters.jump.mockReturnValueOnce(false);
    chapterKey(1);
    expect(ui.toast).toHaveBeenCalledWith('Pas encore de chapitres pour cette vidéo');
    chaptersFlush(p);
    expect(chapters.flush).toHaveBeenCalledWith(p);
  });

  it('désactivés : plus de relevés, les chapitres affichés sont effacés et une touche le dit', () => {
    expect(chaptersOn()).toBe(true);
    toggleChapters();
    expect(chaptersOn()).toBe(false);
    expect(chapters.clear).toHaveBeenCalledWith(p);
    expect(ui.refreshPanel).toHaveBeenCalled();
    chaptersTick(p, { time: 0, duration: 120 });
    expect(chapters.tick).not.toHaveBeenCalled();
    chapterKey(1);
    expect(ui.toast).toHaveBeenCalledWith('Chapitres désactivés dans les réglages');
    toggleChapters();
    expect(chaptersOn()).toBe(true);
  });
});
