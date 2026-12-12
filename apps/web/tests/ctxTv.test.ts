// Menu contextuel en mode TV : nom en tête, « Retour pour fermer » au pied, placé à côté de l'élément choisi.
import { describe, expect, it } from 'vitest';
import { placeBeside, tvFrame, tvHeading } from '../src/ui/ctxTv';
import { state } from '../src/ui/state.js';

const rect = (left: number, right: number, top = 120) => ({ left, right, top, bottom: top + 225, width: right - left, height: 225, x: left, y: top, toJSON: () => ({}) }) as DOMRect;

describe('menu en mode TV', () => {
  it('nom en tête : épisode avec saison et numéro, titre du catalogue, rien pour une chaîne', () => {
    expect(tvHeading({ kind: 'episode', season: 2, episode: 5, model: { name: 'See' } })).toBe('See · S2 · É5');
    state.byKey.set('movie:9', { name: 'La Forêt' });
    expect(tvHeading({ kind: 'title', key: 'movie:9' })).toBe('La Forêt');
    expect(tvHeading({ kind: 'title', key: 'movie:404' })).toBe('');
    expect(tvHeading({ kind: 'channel' })).toBe('');
    expect(tvHeading({ kind: 'fiche', model: { name: 'Dune' } })).toBe('Dune');
    expect(tvHeading({ kind: 'video', name: 'Ma vidéo' })).toBe('Ma vidéo');
    expect(tvHeading({ kind: 'show', key: 'tv:404' })).toBe('');
  });

  it('cadre : en-tête seulement s’il y a un nom, pied « Retour pour fermer » toujours, invisibles aux lecteurs d’écran', () => {
    const m = document.createElement('div');
    m.innerHTML = '<button>Lecture</button>';
    tvFrame(m, 'See');
    expect(m.firstElementChild!.className).toBe('ctx-tvhead');
    expect(m.lastElementChild!.textContent).toBe('↩ Retour pour fermer');
    expect(m.lastElementChild!.getAttribute('aria-hidden')).toBe('true');
    const bare = document.createElement('div');
    tvFrame(bare, '');
    expect(bare.querySelector('.ctx-tvhead')).toBeNull();
  });

  it('à droite de l’élément s’il y a la place, sinon à gauche, haut aligné et dans l’écran', () => {
    const m = document.createElement('div');
    Object.defineProperty(m, 'offsetWidth', { value: 300 });
    Object.defineProperty(m, 'offsetHeight', { value: 400 });
    placeBeside(m, rect(100, 250));
    expect([m.style.left, m.style.top]).toEqual(['268px', '120px']);
    placeBeside(m, rect(800, 950));
    expect(m.style.left).toBe('482px'); // 800 - 18 - 300 : à gauche
    placeBeside(m, rect(100, 250, 600));
    expect(m.style.top).toBe(window.innerHeight - 400 - 8 + 'px');
    placeBeside(m, rect(10, window.innerWidth - 10));
    expect(m.style.left).toBe('10px'); // ni à droite ni à gauche : sur l'élément, dans l'écran
  });
});
