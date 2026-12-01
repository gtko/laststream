import { describe, expect, it } from 'vitest';
import { deviceName, pairUrl, phoneRoute } from '../src/remote/link';
import { pickNext } from '../src/remote/spatial';

const ID = 'A'.repeat(22);
const KEY = 'b'.repeat(22);

describe('télécommande : adresse du QR code', () => {
  it('page du téléphone reconnue, avec ou sans clé', () => {
    expect(phoneRoute(pairUrl('https://app.laststream.app/', ID, KEY).split('/').slice(3).join('/'))).toEqual({ id: ID, key: KEY });
    expect(pairUrl('https://app.laststream.app/', ID, KEY)).toBe(`https://app.laststream.app/#/telecommande/${ID}.${KEY}`);
    expect(phoneRoute(`#/telecommande/${ID}`)).toEqual({ id: ID, key: null });
    expect(phoneRoute('#/telecommande/court')).toBeNull();
    expect(phoneRoute('#/')).toBeNull();
  });

  it('nom du téléphone tiré de l’agent utilisateur', () => {
    expect(deviceName('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)')).toBe('iPhone');
    expect(deviceName('Mozilla/5.0 (Linux; Android 14; Pixel 8 Build/AP1A) Chrome/130')).toBe('Pixel 8');
    expect(deviceName('Mozilla/5.0 (Linux; Android 10; K) Chrome/130 Mobile')).toBe('Android');
    expect(deviceName('Mozilla/5.0 (X11; Linux x86_64)')).toBeNull();
  });
});

describe('télécommande : navigation spatiale', () => {
  const box = (left: number, top: number, width = 100, height = 60) => ({ left, top, width, height });
  // Deux rangées de trois cartes.
  const grid = [box(0, 0), box(120, 0), box(240, 0), box(0, 100), box(120, 100), box(240, 100)];

  it('droite et gauche restent dans la rangée', () => {
    expect(pickNext(grid[0]!, grid.slice(1), 'right')).toBe(0); // grid[1]
    expect(pickNext(grid[2]!, [grid[0]!, grid[1]!, grid[3]!], 'left')).toBe(1);
  });

  it('bas vise la carte alignée, pas la plus proche en diagonale', () => {
    const from = grid[1]!;
    const others = [grid[0]!, grid[2]!, grid[3]!, grid[4]!, grid[5]!];
    expect(others[pickNext(from, others, 'down')]).toBe(grid[4]);
  });

  it('rien dans cette direction : -1', () => {
    expect(pickNext(grid[0]!, grid.slice(1), 'up')).toBe(-1);
    expect(pickNext(grid[2]!, [grid[0]!, grid[1]!], 'right')).toBe(-1);
  });
});
