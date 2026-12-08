import { afterEach, describe, expect, it, vi } from 'vitest';
import { clock, IDLE_MS, idleBars, lpBtn } from '../src/ui/channels/watchChrome';

afterEach(() => vi.useRealTimers());

describe('habillage des lecteurs YouTube et Twitch', () => {
  it('lpBtn échappe le libellé et ajoute classes et attributs', () => {
    const html = lpBtn('back', '<svg></svg>', 'Retour "x"', { extra: ' data-ch-back', cls: 'lp-close' });
    expect(html).toContain('class="lp-btn lp-close"');
    expect(html).toContain('data-yt="back"');
    expect(html).toContain('aria-label="Retour &quot;x&quot;"');
    expect(html).toContain(' data-ch-back>');
    expect(lpBtn('a', '', 'b')).toContain('class="lp-btn"');
  });

  it('clock formate minutes et heures', () => {
    expect(clock(0)).toBe('0:00');
    expect(clock(75.9)).toBe('1:15');
    expect(clock(3725)).toBe('1:02:05');
    expect(clock(-4)).toBe('0:00');
    expect(clock(Number.NaN)).toBe('0:00');
  });

  it('idleBars masque les barres sans activité, sauf en pause ou focus dans la barre du bas', () => {
    vi.useFakeTimers();
    const root = document.createElement('div');
    root.innerHTML = '<div class="lp-bottom"><button>b</button></div>';
    document.body.appendChild(root);
    let paused = false;
    const bars = idleBars(root, () => paused);
    expect(root.classList.contains('is-ui')).toBe(true);
    vi.advanceTimersByTime(IDLE_MS + 10);
    expect(root.classList.contains('is-ui')).toBe(false);
    root.dispatchEvent(new Event('pointermove'));
    expect(root.classList.contains('is-ui')).toBe(true);
    paused = true;
    vi.advanceTimersByTime(IDLE_MS + 10);
    expect(root.classList.contains('is-ui')).toBe(true);
    paused = false;
    root.querySelector('button')?.focus();
    vi.advanceTimersByTime(IDLE_MS + 10);
    expect(root.classList.contains('is-ui')).toBe(true);
    bars.stop();
    root.classList.remove('is-ui');
    root.dispatchEvent(new Event('pointermove'));
    expect(root.classList.contains('is-ui')).toBe(false);
    root.remove();
  });
});
