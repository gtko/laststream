/* Gestes tactiles du lecteur : glisser verticalement règle la luminosité (gauche) ou le volume (droite). */
import { describe, expect, it, vi } from 'vitest';
import { bindGestures, type GestureHooks } from '../src/player/gestures';

function pointer(type: string, x: number, y: number, extra: Partial<{ pointerType: string; isPrimary: boolean; pointerId: number }> = {}): Event {
  const e = new Event(type, { bubbles: true });
  Object.assign(e, { clientX: x, clientY: y, pointerType: 'touch', isPrimary: true, pointerId: 1, ...extra });
  return e;
}

function setup(level: number | null = 0.5, available = true) {
  const root = document.createElement('div');
  root.getBoundingClientRect = () => ({ left: 0, top: 0, width: 200, height: 400, right: 200, bottom: 400, x: 0, y: 0, toJSON: () => ({}) });
  const img = document.createElement('div');
  root.append(img);
  const hooks: GestureHooks = {
    available: () => available,
    brightness: () => true,
    get: vi.fn(() => Promise.resolve(level)),
    set: vi.fn(),
    show: vi.fn(),
    end: vi.fn(),
  };
  const g = bindGestures(root, (el) => el === img, hooks);
  return { root, img, hooks, g };
}
const flush = () => new Promise((r) => setTimeout(r, 0));

describe('gestes tactiles', () => {
  it('glisser vers le haut à droite monte le volume, puis le clic qui suit est ignoré', async () => {
    const { img, hooks, g } = setup();
    img.dispatchEvent(pointer('pointerdown', 150, 300));
    await flush();
    img.dispatchEvent(pointer('pointermove', 150, 280));
    img.dispatchEvent(pointer('pointermove', 150, 130));
    expect(hooks.set).toHaveBeenLastCalledWith('volume', 1);
    expect(hooks.show).toHaveBeenLastCalledWith('volume', 1);
    img.dispatchEvent(pointer('pointerup', 150, 130));
    expect(hooks.end).toHaveBeenCalledWith('volume');
    expect(g.justGestured()).toBe(true);
  });

  it('à gauche, règle la luminosité', async () => {
    const { img, hooks } = setup(0.2);
    img.dispatchEvent(pointer('pointerdown', 20, 100));
    await flush();
    img.dispatchEvent(pointer('pointermove', 20, 130));
    img.dispatchEvent(pointer('pointermove', 20, 300));
    expect(hooks.set).toHaveBeenLastCalledWith('brightness', 0);
  });

  it('ne démarre pas tant que le niveau n’est pas lu, ni sur un glissement de côté', async () => {
    const { img, hooks, g } = setup(null);
    img.dispatchEvent(pointer('pointerdown', 150, 300));
    await flush();
    img.dispatchEvent(pointer('pointermove', 150, 250));
    img.dispatchEvent(pointer('pointermove', 60, 250));
    img.dispatchEvent(pointer('pointerup', 60, 250));
    expect(hooks.set).not.toHaveBeenCalled();
    expect(hooks.end).not.toHaveBeenCalled();
    expect(g.justGestured()).toBe(false);
  });

  it('souris, gestes coupés ou autre doigt : rien', async () => {
    const off = setup(0.5, false);
    off.img.dispatchEvent(pointer('pointerdown', 150, 300));
    off.img.dispatchEvent(pointer('pointermove', 150, 100));
    expect(off.hooks.get).not.toHaveBeenCalled();
    const { img, hooks } = setup();
    img.dispatchEvent(pointer('pointerdown', 150, 300, { pointerType: 'mouse' }));
    img.dispatchEvent(pointer('pointerdown', 150, 300));
    await flush();
    img.dispatchEvent(pointer('pointermove', 150, 100, { pointerId: 2 }));
    img.dispatchEvent(pointer('pointercancel', 150, 100, { pointerId: 2 }));
    expect(hooks.set).not.toHaveBeenCalled();
  });
});
