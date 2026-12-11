// Lecteur à la télécommande (mode TV) : touches selon que les commandes sont affichées, étapes du Retour, déplacement
// entre les boutons du lecteur.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { focusDefault, moveTvFocus, runTvAction, tvBackStep, tvFocusOf, tvPlayerKey } from '../src/ui/playerRemote';
import { keyToAction } from '../src/player/keys';

const hidden = { uiShown: false, focus: 'none' as const };

describe('touches du lecteur en mode TV', () => {
  it('commandes masquées : OK met en pause et affiche les commandes', () => {
    expect(tvPlayerKey('Enter', hidden, 10)).toEqual({ type: 'toggle-play', reveal: true });
  });

  it('commandes masquées : gauche / droite reculent et avancent de 10 s', () => {
    expect(tvPlayerKey('ArrowLeft', hidden, 10)).toEqual({ type: 'seek', by: -10, reveal: true });
    expect(tvPlayerKey('ArrowRight', hidden, 10)).toEqual({ type: 'seek', by: 10, reveal: true });
  });

  it('commandes masquées : haut / bas les affichent (jamais le volume)', () => {
    expect(tvPlayerKey('ArrowUp', hidden, 10)).toEqual({ type: 'reveal' });
    expect(tvPlayerKey('ArrowDown', hidden, 10)).toEqual({ type: 'reveal' });
  });

  it('bouton sélectionné : les flèches passent au bouton voisin et OK active le bouton', () => {
    const ctx = { uiShown: true, focus: 'control' as const };
    expect(tvPlayerKey('ArrowRight', ctx, 10)).toEqual({ type: 'move', dir: 'right' });
    expect(tvPlayerKey('ArrowUp', ctx, 10)).toEqual({ type: 'move', dir: 'up' });
    expect(tvPlayerKey('Enter', ctx, 10)).toBeNull();
  });

  it('barre de progression : gauche / droite déplacent la lecture, haut / bas changent de ligne', () => {
    const ctx = { uiShown: true, focus: 'seek' as const };
    expect(tvPlayerKey('ArrowLeft', ctx, 10)).toEqual({ type: 'seek', by: -10, reveal: true });
    expect(tvPlayerKey('ArrowDown', ctx, 10)).toEqual({ type: 'move', dir: 'down' });
    expect(tvPlayerKey('Enter', ctx, 10)).toEqual({ type: 'toggle-play', reveal: true });
  });

  it('carte en attente (reprise, erreur) sans sélection : la première touche la sélectionne seulement', () => {
    expect(tvPlayerKey('Enter', { ...hidden, pending: true }, 10)).toEqual({ type: 'reveal' });
    expect(tvPlayerKey('ArrowLeft', { ...hidden, pending: true }, 10)).toEqual({ type: 'reveal' });
    expect(tvPlayerKey('Enter', { uiShown: true, focus: 'control', pending: true }, 10)).toBeNull();
  });

  it('les autres touches suivent le chemin habituel (média, Retour)', () => {
    expect(tvPlayerKey('MediaPlayPause', hidden, 10)).toBeNull();
    expect(tvPlayerKey('Escape', hidden, 10)).toBeNull();
    expect(keyToAction('GoBack', { panelOpen: false, typing: false })).toEqual({ type: 'back' });
  });
});

describe('Retour en mode TV', () => {
  it('panneau, puis commandes, puis le lecteur', () => {
    expect(tvBackStep({ panelOpen: true, uiShown: true })).toBe('panel');
    expect(tvBackStep({ panelOpen: false, uiShown: true })).toBe('hide');
    expect(tvBackStep({ panelOpen: false, uiShown: false })).toBe('leave');
  });
});

describe('déplacement entre les boutons du lecteur', () => {
  afterEach(() => document.body.replaceChildren());

  /** Lecteur minimal : barre du haut, progression, barre du bas, avec des positions posées à la main (jsdom ne calcule rien). */
  function player() {
    const root = document.createElement('div');
    root.className = 'lp is-ui';
    root.innerHTML =
      '<div class="lp-top"><button data-act="close">←</button><button data-act="info">i</button></div>' +
      '<div class="lp-center"><button data-role="bigplay">▶</button></div>' +
      '<div class="lp-bottom"><div class="lp-seek" tabindex="0"></div><div class="lp-row">' +
      '<button data-role="play">▶</button><button data-act="panel:episodes">Épisodes</button><button data-act="source">Sources</button></div></div>';
    document.body.append(root);
    const at = (sel: string, left: number, top: number, width = 40, height = 40) => {
      const el = root.querySelector(sel) as HTMLElement;
      el.getBoundingClientRect = () => ({ left, top, width, height, right: left + width, bottom: top + height, x: left, y: top, toJSON: () => ({}) });
    };
    at('[data-act="close"]', 20, 20);
    at('[data-act="info"]', 1200, 20);
    at('[data-role="bigplay"]', 600, 300, 80, 80);
    at('.lp-seek', 20, 600, 1240, 10);
    at('[data-role="play"]', 20, 650);
    at('[data-act="panel:episodes"]', 200, 650, 120);
    at('[data-act="source"]', 400, 650, 120);
    return root;
  }

  it('commence sur Lecture / pause, puis va à droite, monte sur la progression et jamais sur les boutons du centre', () => {
    const root = player();
    expect(tvFocusOf(root)).toBe('none');
    focusDefault(root);
    expect(document.activeElement?.getAttribute('data-role')).toBe('play');
    expect(tvFocusOf(root)).toBe('control');
    expect(moveTvFocus(root, 'right')).toBe(true);
    expect(document.activeElement?.getAttribute('data-act')).toBe('panel:episodes');
    expect(moveTvFocus(root, 'right')).toBe(true);
    expect(document.activeElement?.getAttribute('data-act')).toBe('source');
    expect(moveTvFocus(root, 'up')).toBe(true);
    expect(tvFocusOf(root)).toBe('seek');
    expect(moveTvFocus(root, 'up')).toBe(true);
    expect(document.activeElement?.getAttribute('data-role')).not.toBe('bigplay');
    expect(root.querySelector('.lp-top')?.contains(document.activeElement)).toBe(true);
  });

  it('de la barre de progression, bas ramène sur Lecture / pause', () => {
    const root = player();
    (root.querySelector('.lp-seek') as HTMLElement).focus();
    expect(moveTvFocus(root, 'down')).toBe(true);
    expect(document.activeElement?.getAttribute('data-role')).toBe('play');
  });

  it('au bord, la sélection ne bouge pas', () => {
    const root = player();
    focusDefault(root);
    expect(moveTvFocus(root, 'down')).toBe(false);
    expect(moveTvFocus(root, 'left')).toBe(false);
    expect(document.activeElement?.getAttribute('data-role')).toBe('play');
  });
});

describe('exécution d’une touche', () => {
  afterEach(() => document.body.replaceChildren());
  const ops = () => ({ ready: true, togglePlay: vi.fn(), seekBy: vi.fn(), wake: vi.fn() });
  const root = () => {
    const r = document.createElement('div');
    r.innerHTML = '<div class="lp-bottom"><div class="lp-seek" tabindex="0"></div><div class="lp-row"><button data-role="play">▶</button></div></div>';
    document.body.append(r);
    for (const el of r.querySelectorAll<HTMLElement>('.lp-seek, button')) el.getBoundingClientRect = () => ({ left: 0, top: 0, width: 40, height: 40, right: 40, bottom: 40, x: 0, y: 0, toJSON: () => ({}) });
    return r;
  };

  it('avance : déplace la lecture et sélectionne la barre de progression', () => {
    const r = root();
    const o = ops();
    runTvAction(r, { type: 'seek', by: 10, reveal: true }, o);
    expect(o.wake).toHaveBeenCalled();
    expect(o.seekBy).toHaveBeenCalledWith(10);
    expect(tvFocusOf(r)).toBe('seek');
  });

  it('OK : pause / lecture puis sélection de Lecture ; rien ne se lance sans vidéo prête', () => {
    const r = root();
    const o = ops();
    runTvAction(r, { type: 'toggle-play', reveal: true }, o);
    expect(o.togglePlay).toHaveBeenCalled();
    expect(document.activeElement?.getAttribute('data-role')).toBe('play');
    const idle = { ...ops(), ready: false };
    runTvAction(r, { type: 'toggle-play', reveal: true }, idle);
    runTvAction(r, { type: 'seek', by: -10, reveal: true }, idle);
    expect(idle.togglePlay).not.toHaveBeenCalled();
    expect(idle.seekBy).not.toHaveBeenCalled();
  });

  it('affichage et déplacement', () => {
    const r = root();
    const o = ops();
    runTvAction(r, { type: 'reveal' }, o);
    expect(document.activeElement?.getAttribute('data-role')).toBe('play');
    runTvAction(r, { type: 'move', dir: 'up' }, o);
    expect(o.wake).toHaveBeenCalledTimes(2);
  });
});
