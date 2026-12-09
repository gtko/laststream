/* Image améliorée côté session : panneau, application au moteur et « Comparer avant / après ». */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const shell = vi.hoisted(() => ({ pictures: true }));
vi.mock('../src/player/shell', async (orig) => ({ ...(await orig<typeof import('../src/player/shell')>()), shellHasPictures: () => shell.pictures }));
vi.mock('../src/player/picture/glPicture', () => ({ syncHtmlPicture: () => 'on' }));

const { S } = await import('../src/player/sessionState');
const { applyPicture, closeCompare, isComparing, openCompare, picturePanel } = await import('../src/player/sessionPicture');
import type { PlayerSession, PlayerUI } from '../src/player/sessionTypes';

const root = document.createElement('div');
function mpv() { return { kind: 'mpv', picture: null, backend: 'mpv', ipc: { send: vi.fn() } }; }
function html() { return { kind: 'html', picture: null, pictureNow: 'off', pic: { setSplit: vi.fn() }, pictureSync: null }; }
const session = (engine: unknown) => ({ engine, req: { key: 'movie:1' }, model: { genreIds: [16], year: 1990 } }) as unknown as PlayerSession;

beforeEach(() => {
  shell.pictures = true;
  root.replaceChildren();
  root.className = '';
  document.body.replaceChildren(root);
  S.ui = { root } as unknown as PlayerUI;
  S.html = null;
  localStorage.clear();
  closeCompare();
});

describe('image améliorée côté session', () => {
  it('panneau et application : mpv reçoit le profil, état « on »', async () => {
    const e = mpv();
    S.P = session(e);
    await applyPicture(S.P);
    const panel = picturePanel(S.P);
    expect(panel.available).toBe(true);
    expect(panel.state).toBe(e.picture ? 'on' : 'off');
    expect(e.ipc.send).toHaveBeenCalledWith('mpv-set-prop', ['picture', expect.any(String)]);
  });

  it('navigateur : le rendu WebGL est chargé à la demande quand un profil est voulu', async () => {
    vi.stubGlobal('WebGL2RenderingContext', class {});
    localStorage.setItem('laststream.player.picture', 'film');
    const e = html();
    S.P = session(e);
    await expect(applyPicture(S.P)).resolves.toBe('on');
    vi.unstubAllGlobals();
  });

  it('Comparer dans le navigateur : curseur à la souris et au clavier, puis Terminer', () => {
    const e = html();
    S.P = session(e);
    root.getBoundingClientRect = () => ({ left: 0, width: 200, top: 0, height: 100, right: 200, bottom: 100, x: 0, y: 0, toJSON: () => ({}) });
    openCompare();
    expect(isComparing()).toBe(true);
    const el = root.querySelector('.lp-cmp') as HTMLElement;
    el.setPointerCapture = vi.fn();
    el.dispatchEvent(Object.assign(new MouseEvent('pointerdown', { bubbles: true, clientX: 50 }), { pointerId: 1 }));
    expect(e.pic.setSplit).toHaveBeenLastCalledWith(0.25);
    el.dispatchEvent(new MouseEvent('pointermove', { bubbles: true, clientX: 100 }));
    expect(e.pic.setSplit).toHaveBeenLastCalledWith(0.5);
    el.dispatchEvent(new MouseEvent('pointerup', { bubbles: true }));
    const line = root.querySelector('.lp-cmp-line') as HTMLElement;
    line.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
    expect(line.style.left).toBe('45%');
    line.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    openCompare();
    expect(root.querySelectorAll('.lp-cmp')).toHaveLength(1);
    (root.querySelector('[data-cmp="done"]') as HTMLElement).click();
    expect(isComparing()).toBe(false);
    expect(e.pic.setSplit).toHaveBeenLastCalledWith(null);
  });

  it('Comparer avec mpv : deux boutons basculent l’image entière', () => {
    const e = mpv();
    S.P = session(e);
    openCompare();
    (root.querySelector('[data-cmp="before"]') as HTMLElement).click();
    expect(e.ipc.send).toHaveBeenLastCalledWith('mpv-set-prop', ['picture', '']);
    expect(root.querySelector('[data-cmp="before"]')!.getAttribute('aria-pressed')).toBe('true');
    root.querySelector('.lp-cmp')!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    closeCompare();
    S.P = session({ kind: 'native' });
    openCompare();
    expect(isComparing()).toBe(false);
  });
});
