// Badge « Prêt » sur « Lecture » : posé quand la lecture est préparée d'avance, retiré à l'échec, à l'oubli ou après 10 min.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { isReady, onPrelaunch, resetReadyBadges, setReadyKeyOf, syncReadyBadges } from '../src/ui/prelaunchBadge';

let clock = 0;
beforeEach(() => {
  clock = 1_000;
  resetReadyBadges(() => clock);
  document.body.innerHTML = '<button data-play id="a" data-k="movie:1::"></button><button data-play id="b"></button><button data-play data-play-key="tv:9" id="c"></button>';
  setReadyKeyOf((btn) => btn.dataset.k || null);
});
afterEach(() => { document.body.innerHTML = ''; vi.useRealTimers(); resetReadyBadges(); });

const badge = (id: string) => document.querySelector('#' + id + ' .play-ready');

describe('badge « Prêt »', () => {
  it('apparaît sur le bouton du titre prêt, pas sur les autres', () => {
    window.dispatchEvent(new CustomEvent('ls:prelaunch', { detail: { key: 'movie:1::', status: 'ready' } }));
    expect(isReady('movie:1::')).toBe(true);
    expect(badge('a')?.textContent).toBe('Prêt');
    expect(document.getElementById('a')?.classList.contains('is-prepared')).toBe(true);
    expect(badge('b')).toBeNull();
    expect(badge('c')).toBeNull();
    syncReadyBadges(); // déjà posé : pas de doublon
    expect(document.querySelectorAll('#a .play-ready')).toHaveLength(1);
  });

  it('disparaît à l’échec et après 10 min', () => {
    vi.useFakeTimers();
    onPrelaunch({ key: 'movie:1::', status: 'ready' });
    onPrelaunch({ key: 'movie:1::', status: 'failed' });
    expect(badge('a')).toBeNull();
    onPrelaunch({ key: 'movie:1::', status: 'ready' });
    clock += 10 * 60_000;
    vi.advanceTimersByTime(10 * 60_000 + 60);
    expect(isReady('movie:1::')).toBe(false);
    expect(badge('a')).toBeNull();
  });

  it('ignore un événement sans clé ; bouton recréé : badge remis', () => {
    onPrelaunch(null);
    onPrelaunch({ status: 'ready' });
    expect(document.querySelector('.play-ready')).toBeNull();
    onPrelaunch({ key: 'movie:1::', status: 'ready' });
    document.body.innerHTML = '<button data-play data-k="movie:1::"></button>';
    syncReadyBadges(document.body);
    expect(document.querySelector('.play-ready')).not.toBeNull();
  });
});
