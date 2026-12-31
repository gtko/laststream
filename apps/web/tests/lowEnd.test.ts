// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { lowEndDevice } from '../src/player/lowEnd';

const setMem = (v: number | undefined) => Object.defineProperty(navigator, 'deviceMemory', { value: v, configurable: true });

afterEach(() => { setMem(undefined); delete document.documentElement.dataset.tvLite; delete document.documentElement.dataset.lite; });

describe('appareil modeste', () => {
  it('box Android TV (rendu allégé) ou 2 Go de mémoire annoncés', () => {
    expect(lowEndDevice()).toBe(false);
    document.documentElement.dataset.tvLite = '1';
    expect(lowEndDevice()).toBe(true);
    delete document.documentElement.dataset.tvLite;
    setMem(2);
    expect(lowEndDevice()).toBe(true);
    setMem(4);
    expect(lowEndDevice()).toBe(false);
    setMem(0);
    expect(lowEndDevice()).toBe(false);
  });
  it('mode économie actif', () => {
    document.documentElement.dataset.lite = '1';
    expect(lowEndDevice()).toBe(true);
  });
});
