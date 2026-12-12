// « Qui est à l'écran ? » en mode TV (Android TV, TV LG, interface TV forcée) : proposé comme ailleurs, piloté à la télécommande.
import fs from 'node:fs';
import path from 'node:path';
import { beforeAll, describe, expect, it, vi } from 'vitest';

vi.mock('../src/faces/recognize', () => ({ prepare: async () => {}, FrameProtectedError: class extends Error {} }));
const alice = { id: 1, name: 'Alice', role: 'Reine', photo: 'https://img/a.jpg' };
const face = { box: { x: 10, y: 10, width: 50, height: 50 } };
vi.mock('../src/faces/identify', () => ({
  identify: async (_f: unknown, _c: unknown, opts: { found?(fs: unknown[]): void }) => {
    opts.found?.([face]);
    return { found: [face], matches: [{ ...face, person: alice, likely: false, distance: 0.3, candidates: [{ person: alice, distance: 0.3, likeness: 100 }] }] };
  },
}));

const flush = async () => { for (let i = 0; i < 10; i++) await new Promise((r) => setTimeout(r, 0)); };

beforeAll(() => {
  (globalThis as Record<string, unknown>).ResizeObserver = class { observe() {} disconnect() {} };
});

describe('mode TV', () => {
  it('le bouton est proposé quand le titre a un casting illustré (plus de refus « TV trop lente »)', async () => {
    localStorage.setItem('laststream.ui.tv', '1');
    const { isTvDevice } = await import('../src/ui/device');
    expect(isTvDevice()).toBe(true);
    // Page de l'app (modale, barre…) : sessionWho tire des modules qui la lisent à l'import.
    const indexHtml = fs.readFileSync(path.resolve(__dirname, '../index.html'), 'utf8');
    document.body.innerHTML = indexHtml.slice(indexHtml.indexOf('<body>') + 6, indexHtml.indexOf('</body>')).replace(/<script[\s\S]*?<\/script>/g, '');
    const { whoAvailable, whoOffered } = await import('../src/player/sessionWho');
    const p = { model: { cast: [alice] }, engine: { kind: 'html' } } as unknown as Parameters<typeof whoOffered>[0];
    expect(whoOffered(p)).toBe(true);
    expect(whoAvailable(p)).toBe(true);
    localStorage.removeItem('laststream.ui.tv');
  });

  it('Retour (Échap de la TV LG, GoBack d’Android) referme le calque affiché et l’indique au lecteur', async () => {
    const { openWho } = await import('../src/player/whoView');
    document.body.replaceChildren();
    const root = document.createElement('div');
    document.body.append(root);
    const source = { grab: async () => document.createElement('canvas'), surface: () => ({ left: 0, top: 0, width: 640, height: 360, fit: 'contain' as const }), watch: () => () => {} };
    for (const key of ['Escape', 'GoBack']) {
      const view = openWho(root, source, [alice], { auto: false, person: vi.fn(), cast: vi.fn(), closed: vi.fn() } as never);
      await flush();
      expect(view.open).toBe(true);
      expect(view.key(new KeyboardEvent('keydown', { key: 'ArrowRight' }))).toBe(true);
      expect(view.key(new KeyboardEvent('keydown', { key }))).toBe(true);
      expect(view.open).toBe(false);
    }
  });

  it('OK sur un visage entre dans le panneau, Retour revient au visage puis referme', async () => {
    const { openWho } = await import('../src/player/whoView');
    document.body.replaceChildren();
    const root = document.createElement('div');
    document.body.append(root);
    const source = { grab: async () => document.createElement('canvas'), surface: () => ({ left: 0, top: 0, width: 640, height: 360, fit: 'contain' as const }), watch: () => () => {} };
    const view = openWho(root, source, [alice], { auto: false, person: vi.fn(), cast: vi.fn(), closed: vi.fn() } as never);
    await flush();
    const face = root.querySelector<HTMLElement>('.lp-who-face')!;
    expect(document.activeElement).toBe(face);
    expect(view.key(new KeyboardEvent('keydown', { key: 'Enter' }))).toBe(true);
    expect(root.querySelector('.lp-who-side')!.contains(document.activeElement)).toBe(true);
    expect(view.key(new KeyboardEvent('keydown', { key: 'GoBack' }))).toBe(true);
    expect(document.activeElement?.classList.contains('lp-who-face')).toBe(true);
    expect(view.open).toBe(true);
    expect(view.key(new KeyboardEvent('keydown', { key: 'GoBack' }))).toBe(true);
    expect(view.open).toBe(false);
  });
});
