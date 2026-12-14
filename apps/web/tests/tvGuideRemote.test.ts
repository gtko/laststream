import { afterEach, describe, expect, it, vi } from 'vitest';
import { cellFlags, guideHint, TINY_CELL_PX, watchGuideFocus } from '../src/ui/tvGuideRemote';
import { REMOTE_SKIP } from '../src/remote/spatial';

afterEach(() => {
  delete document.documentElement.dataset.device;
  document.body.innerHTML = '';
});

describe('guide TV à la télécommande', () => {
  it('cases finies ou trop étroites marquées, sautées par la télécommande', () => {
    expect(cellFlags(100, 200, 50)).toBe('');
    expect(cellFlags(100, 200, 100)).toBe(' data-past');
    expect(cellFlags(100, TINY_CELL_PX - 1, 50)).toBe(' data-tiny');
    document.body.innerHTML = '<button class="epg-cell" data-past></button><button class="epg-cell" data-tiny></button><button class="epg-cell is-now"></button><button class="epg-fav"></button>';
    const [past, tiny, now, fav] = Array.from(document.querySelectorAll('button'));
    expect(past!.matches(REMOTE_SKIP)).toBe(true);
    expect(tiny!.matches(REMOTE_SKIP)).toBe(true);
    expect(now!.matches(REMOTE_SKIP)).toBe(false);
    expect(fav!.matches(REMOTE_SKIP)).toBe(true); // favoris : menu « OK maintenu »
  });

  it('phrase d’aide selon l’appareil', () => {
    expect(guideHint()).toMatch(/Entrée lance la chaîne/);
    document.documentElement.dataset.device = 'tv';
    expect(guideHint()).toMatch(/OK lance la chaîne, OK maintenu/);
  });

  it('en TV, le programme choisi montre son détail après 200 ms d’arrêt ; au bureau, rien au focus', () => {
    vi.useFakeTimers();
    document.body.innerHTML = '<div id="g"><button data-tvprog="tf1|1700">A</button><button class="other">B</button></div>';
    const root = document.getElementById('g')!;
    const show = vi.fn();
    const stop = watchGuideFocus(root, show);
    const cell = root.querySelector<HTMLElement>('[data-tvprog]')!;
    cell.focus();
    vi.advanceTimersByTime(250);
    expect(show).not.toHaveBeenCalled();
    cell.blur();
    document.documentElement.dataset.device = 'tv';
    cell.focus();
    expect(show).not.toHaveBeenCalled(); // pas encore : évite les rafales en parcourant la grille
    vi.advanceTimersByTime(200);
    expect(show).toHaveBeenCalledWith('tf1', '1700');
    root.querySelector<HTMLElement>('.other')!.focus();
    vi.advanceTimersByTime(250);
    expect(show).toHaveBeenCalledTimes(1);
    stop();
    vi.useRealTimers();
  });
});
