// Fiche sur box Android TV : bande-annonce montée dans l'unique iframe YouTube réutilisable, arrêtée proprement,
// et retirée de la page dès que la lecture d'un film démarre (elle décodait en logiciel sous le lecteur).
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

let preview: typeof import('../src/ui/preview');

beforeAll(async () => {
  const html = fs.readFileSync(path.resolve(__dirname, '../index.html'), 'utf8');
  document.body.innerHTML = html.slice(html.indexOf('<body>') + 6, html.indexOf('</body>')).replace(/<script[\s\S]*?<\/script>/g, '');
  if (!('ResizeObserver' in globalThis)) {
    (globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver = class { observe() { /* sans effet */ } disconnect() { /* sans effet */ } };
  }
  (globalThis as unknown as { IntersectionObserver: unknown }).IntersectionObserver = class {
    constructor(private cb: (e: { isIntersecting: boolean }[]) => void) {}
    observe() { this.cb([{ isIntersecting: true }]); }
    disconnect() { /* sans effet */ }
  };
  localStorage.setItem('laststream.ambient', '1');
  preview = await import('../src/ui/preview');
});

afterEach(() => {
  preview.stopFichePoolPreview();
  preview.destroyYoutubePool();
  vi.useRealTimers();
});

function mountFiche(): HTMLElement {
  const root = document.getElementById('detail') as HTMLElement;
  root.innerHTML = '<div class="f-bg"></div><div class="f-first"></div>'; // eslint-disable-line laststream/no-html-sink -- gabarit de test statique
  return root;
}

describe('aperçu de la fiche par le pool YouTube', () => {
  it('monte la bande-annonce après le délai, dans l’iframe du pool, puis l’arrête', () => {
    vi.useFakeTimers();
    const root = mountFiche();
    const auto = { start: vi.fn(), attach: vi.fn(), stop: vi.fn() };
    preview.startFichePoolPreview({ trailer: 'abc' }, auto);
    expect(auto.start).toHaveBeenCalled();
    expect(root.querySelector('.f-video')).toBeNull();
    vi.advanceTimersByTime(3100);
    const fr = root.querySelector('.f-video iframe') as HTMLIFrameElement;
    expect(fr).not.toBeNull();
    expect(preview.getYoutubePoolIframe()).toBe(fr);
    fr.dispatchEvent(new Event('load'));
    expect(auto.attach).toHaveBeenCalledWith(fr);
    preview.stopFichePoolPreview();
    expect(auto.stop).toHaveBeenCalled();
    expect(root.querySelector('.f-video')).toBeNull();
  });

  it('sans bande-annonce : rien n’est monté', () => {
    vi.useFakeTimers();
    const root = mountFiche();
    preview.startFichePoolPreview({});
    vi.advanceTimersByTime(5000);
    expect(root.querySelector('iframe')).toBeNull();
  });

  it('la lecture qui démarre retire toute iframe YouTube de la page', () => {
    vi.useFakeTimers();
    const root = mountFiche();
    preview.startFichePoolPreview({ trailer: 'abc' });
    vi.advanceTimersByTime(3100);
    expect(root.querySelector('iframe')).not.toBeNull();
    window.dispatchEvent(new CustomEvent('ls-player-starting'));
    expect(document.querySelector('iframe[src*="youtube"]')).toBeNull();
    expect(preview.getYoutubePoolIframe()).toBeNull();
  });
});
