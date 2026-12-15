// Enchaînement des scènes cultes en plein écran (ui/sceneReel.ts) : ouverture, boucle, commandes, clavier, glissé.
// Le parcours complet depuis la page est dans scenesPage.test.ts ; ici l'enchaînement seul, avec des lectures simulées.
import { describe, expect, it, vi } from 'vitest';
import type { SceneFilm } from '../src/data/scenes';
import type { PreviewOptions } from '../src/ui/scenePreview';
import { closeReel, openReel, reelOpen } from '../src/ui/sceneReel';

vi.mock('../src/data/scenes', async (orig) => ({ ...(await orig<typeof import('../src/data/scenes')>()), locateScene: async () => 100 }));
vi.mock('../src/ui/library', () => ({ laterButtonHTML: (key: string) => '<button type="button" class="btn-round" data-later="' + key + '"></button>' }));

const film = (i: number): SceneFilm => ({
  def: { id: 's' + i, imdb: 'tt000000' + i, year: 2000 + i, q: 'Réplique ' + i, moods: ['rire'] },
  tmdbId: i, title: 'Film ' + i, year: String(2000 + i), posterPath: '', backdropPath: '/b' + i + '.jpg', overview: '',
} as unknown as SceneFilm);

function open(n = 3) {
  const calls: Array<{ o: PreviewOptions; released: number; v: HTMLVideoElement }> = [];
  const launched: Array<{ id: string; pos: number | null }> = [];
  const closed = vi.fn();
  const host = document.createElement('div');
  document.body.append(host);
  openReel({
    films: Array.from({ length: n }, (_, i) => film(i + 1)), index: 0, label: 'Test', opener: null, host,
    line: (f) => f.def.q,
    preview: (_h, o) => {
      const v = document.createElement('video');
      v.pause = () => undefined;
      v.play = async () => undefined;
      const c = { o, released: 0, v };
      calls.push(c);
      return { stop: () => undefined, release: () => { c.released++; }, position: () => 105, video: () => v };
    },
    launch: (f, pos) => { launched.push({ id: f.def.id, pos }); },
    onClose: closed,
  });
  const root = host.querySelector('.sc-reel') as HTMLElement;
  const key = (k: string, target: Element = root) => target.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true }));
  return { host, root, calls, launched, closed, key, kick: () => root.querySelector('.sc-rl-kick')?.textContent };
}

describe('enchaînement des scènes', () => {
  it('rien à enchaîner : rien ne s’ouvre', () => {
    openReel({ films: [], index: 0, label: '', opener: null, host: document.body, line: () => '', preview: () => { throw new Error('non'); }, launch: () => undefined, onClose: () => undefined });
    expect(reelOpen()).toBe(false);
  });

  it('son, pause, progression, scène suivante par la carte « Ensuite », film complet depuis la position', async () => {
    const r = open();
    expect(reelOpen()).toBe(true);
    await vi.waitFor(() => expect(r.calls).toHaveLength(3));
    expect(r.kick()).toBe('Scène 1 sur 3 · Test');
    r.calls[0]?.o.onPlaying();
    expect(r.root.classList.contains('is-wait')).toBe(false);
    (r.root.querySelector('[data-rlmute]') as HTMLElement).click();
    expect(r.calls[0]?.v.muted).toBe(true);
    expect(r.root.querySelector('[data-rlmute]')?.getAttribute('aria-pressed')).toBe('true');
    r.key('m');
    expect(r.calls[0]?.v.muted).toBe(false);
    (r.root.querySelector('[data-rlpause]') as HTMLElement).click();
    expect(r.root.querySelector('[data-rlpause]')?.getAttribute('aria-pressed')).toBe('true');
    r.calls[0]?.o.onEnd(); // en pause : on reste sur la scène
    expect(r.kick()).toBe('Scène 1 sur 3 · Test');
    r.key(' ');
    await new Promise((res) => setTimeout(res, 300));
    expect((r.root.querySelector('.sc-rl-segs .is-now b') as HTMLElement).style.width).not.toBe('');
    (r.root.querySelector('.sc-rl-nx') as HTMLElement).click();
    expect(r.kick()).toBe('Scène 2 sur 3 · Test');
    (r.root.querySelector('[data-rlnav="1"]') as HTMLElement).click();
    (r.root.querySelector('[data-rlnav="1"]') as HTMLElement).click();
    expect(r.kick()).toBe('Scène 1 sur 3 · Test');
    (r.root.querySelector('[data-rlfilm]') as HTMLElement).click();
    expect(r.launched).toEqual([{ id: 's1', pos: 105 }]);
    expect(reelOpen()).toBe(false);
    expect(r.closed).toHaveBeenCalled();
  });

  it('clavier : ↓ vers les boutons, ↑ revient à l’écran, ↑ depuis l’écran vers les commandes ; glissé du doigt', async () => {
    const r = open();
    await vi.waitFor(() => expect(r.calls).toHaveLength(3));
    r.root.focus();
    r.key('ArrowDown');
    expect(document.activeElement?.hasAttribute('data-rlfilm')).toBe(true);
    r.key('ArrowUp', document.activeElement as Element);
    expect(document.activeElement).toBe(r.root);
    r.key('ArrowUp');
    expect(document.activeElement?.hasAttribute('data-rlpause')).toBe(true);
    r.key('ArrowDown', document.activeElement as Element);
    expect(document.activeElement).toBe(r.root);
    r.key('Enter');
    expect(r.root.querySelector('[data-rlpause]')?.getAttribute('aria-pressed')).toBe('true');
    r.key('x');
    const stage = r.root.querySelector('.sc-rl-stage') as HTMLElement;
    stage.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, clientX: 400 }) as PointerEvent);
    r.root.dispatchEvent(new MouseEvent('pointerup', { bubbles: true, clientX: 200 }) as PointerEvent);
    expect(r.kick()).toBe('Scène 2 sur 3 · Test');
    // Illisibles : message, puis la suivante ; au tour complet sans rien de lisible, l'enchaînement s'arrête sur un message.
    (r.root.querySelector('[data-rlpause]') as HTMLElement).click(); // en pause : reprise plus bas
    for (const c of r.calls) c.o.onFail('Illisible');
    expect(r.root.querySelector('.sc-rl-nx small')?.textContent).toContain('Indisponible');
    (r.root.querySelector('[data-rlpause]') as HTMLElement).click();
    expect(r.root.querySelector('.sc-rl-msg')?.textContent).toBe('Illisible');
    r.key('ArrowRight');
    r.key('ArrowRight');
    expect(r.root.querySelector('.sc-rl-msg')?.textContent).toContain('Aucune de ces scènes');
    r.calls[1]?.o.onReady?.();
    r.key('Escape');
    expect(reelOpen()).toBe(false);
    closeReel();
  });
});
