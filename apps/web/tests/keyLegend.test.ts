// Légende des touches en bas de l'écran (variante 1, 2026-12-12) : ce que font les touches sur l'élément choisi.
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

let lg: typeof import('../src/ui/keyLegend');
let stateMod: typeof import('../src/ui/state.js');

beforeAll(async () => {
  const html = fs.readFileSync(path.resolve(__dirname, '../index.html'), 'utf8');
  document.body.innerHTML = html.slice(html.indexOf('<body>') + 6, html.indexOf('</body>')).replace(/<script[\s\S]*?<\/script>/g, '');
  window.scrollTo = () => undefined;
  lg = await import('../src/ui/keyLegend');
  stateMod = await import('../src/ui/state.js');
});

const zone = (): HTMLElement => document.getElementById('lg-zone') as HTMLElement;
const labels = (el: Element | null, mode: 'tv' | 'desk' = 'tv'): string[] => lg.legendFor(el, mode).map((e) => e.keys.join('+') + (e.sub ? ' ' + e.sub : '') + ' ' + e.label);
function add<T extends HTMLElement>(html: string): T {
  zone().insertAdjacentHTML('beforeend', html);
  return zone().lastElementChild as T;
}

beforeEach(() => {
  document.documentElement.dataset.device = 'tv';
  const z = document.createElement('div');
  z.id = 'lg-zone';
  document.body.appendChild(z);
});
afterEach(() => {
  zone().remove();
  delete document.documentElement.dataset.device;
  document.documentElement.classList.remove('has-tv-rail', 'tv-peek-on');
  document.body.classList.remove('modal-open');
});

describe('légende en mode TV', () => {
  it('vignette de titre : ouvrir, OK maintenu pour plus d’actions, retour', () => {
    const t = add('<div class="card" role="button" tabindex="0" data-tile="movie:7"></div>');
    expect(labels(t)).toEqual(['OK Ouvrir', 'OK maintenu Plus d’actions', '↩ Retour']);
  });

  it('épisode : lire ; chaîne : regarder ; acteur : voir la fiche', () => {
    (stateMod.state as any).model = { key: 'tv:1', id: 1, name: 'Série' };
    const ep = add('<li class="ep" data-ep="1:2"><button class="ep-main">É2</button></li>').firstElementChild;
    expect(labels(ep)[0]).toBe('OK Lire');
    expect(labels(add('<button data-tvplay="ch1">TF1</button>'))[0]).toBe('OK Regarder');
    expect(labels(add('<button data-person="12">Acteur</button>'))[0]).toBe('OK Voir la fiche');
  });

  it('vidéo YouTube de « Reprendre » : lire, OK maintenu pour la retirer', () => {
    const slot = add<HTMLElement>('<div id="cont-slot"><div class="card cont-yt" role="button" tabindex="0" data-tile="yt:abc"><span class="cont-name">V</span></div></div>');
    expect(labels(slot.firstElementChild)).toEqual(['OK Lire', 'OK maintenu Plus d’actions', '↩ Retour']);
  });

  it('bouton ordinaire : valider ; curseur : régler ; menu ouvert : choisir, valider, fermer', () => {
    expect(labels(add('<button>Réglages</button>'))).toEqual(['OK Valider', '↩ Retour']);
    expect(labels(add('<div role="slider" tabindex="0"></div>'))[0]).toBe('◀+▶ Régler');
    const item = add('<div class="ctxmenu"><button>Lecture</button></div>').firstElementChild;
    expect(labels(item)).toEqual(['▲+▼ Choisir', 'OK Valider', '↩ Fermer']);
  });

  it('« ◀ Menu » près du bord gauche quand le menu en rail est là ; son de l’aperçu quand il est ouvert', () => {
    const t = add<HTMLElement>('<div class="card" role="button" tabindex="0" data-tile="movie:7"></div>');
    expect(labels(t)).not.toContain('◀ Menu');
    document.documentElement.classList.add('has-tv-rail', 'tv-peek-on');
    t.getBoundingClientRect = () => ({ left: 140 } as DOMRect);
    expect(labels(t)).toContain('◀ Menu');
    expect(labels(t)).toContain('⏯ Son de l’aperçu');
    t.getBoundingClientRect = () => ({ left: 900 } as DOMRect);
    expect(labels(t)).not.toContain('◀ Menu');
  });

  it('« Ma liste » triée à la main : OK maintenu déplace l’affiche', () => {
    const t = add('<div data-reorder="1"><div class="card" role="button" tabindex="0" data-tile="movie:7"></div></div>').firstElementChild;
    expect(labels(t)).toEqual(['OK Ouvrir', 'OK maintenu Déplacer', '↩ Retour']);
  });

  it('rien sans élément choisi', () => {
    expect(lg.legendFor(document.body, 'tv')).toEqual([]);
    expect(lg.legendFor(null, 'tv')).toEqual([]);
  });
});

describe('légende au clavier, sur ordinateur', () => {
  it('affiche : Entrée, Maj+F10 pour plus d’actions ; champ de saisie : rien', () => {
    delete document.documentElement.dataset.device;
    const t = add('<div class="card" role="button" tabindex="0" data-tile="movie:7"></div>');
    expect(labels(t, 'desk')).toEqual(['Entrée Ouvrir', 'Maj+F10 Plus d’actions', 'Tab Suivant']);
    expect(labels(add('<input>'), 'desk')).toEqual([]);
    const more = add('<div class="card" role="button" tabindex="0" data-tile="movie:7"><button class="t-more">…</button></div>').firstElementChild;
    expect(labels(more, 'desk')).toEqual(['Entrée Valider', 'Tab Suivant']); // « … » : un bouton, pas la carte
  });
});

describe('affichage', () => {
  it('apparaît à la première touche réelle, suit le focus, s’efface après quelques secondes', () => {
    vi.useFakeTimers();
    const raf = vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => { cb(0); return 0; });
    lg.startKeyLegend('tv');
    const bar = document.querySelector('.key-legend') as HTMLElement;
    expect(bar.getAttribute('aria-hidden')).toBe('true');
    const t = add<HTMLElement>('<button data-person="3">Actrice</button>');
    t.focus();
    expect(bar.classList.contains('is-on')).toBe(false);
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight' })); // non réelle : ignorée
    expect(bar.classList.contains('is-on')).toBe(false);
    lg.onLegendKey(new KeyboardEvent('keydown', { key: 'ArrowRight' }), true);
    expect(bar.classList.contains('is-on')).toBe(true);
    expect(bar.textContent).toContain('Voir la fiche');
    document.body.classList.add('modal-open'); // lecture ou fenêtre : rien
    t.blur();
    t.focus();
    expect(bar.classList.contains('is-on')).toBe(false);
    document.body.classList.remove('modal-open');
    t.blur();
    t.focus();
    expect(bar.classList.contains('is-on')).toBe(true);
    vi.advanceTimersByTime(lg.LEGEND_HIDE_MS);
    expect(bar.classList.contains('is-on')).toBe(false);
    raf.mockRestore();
    vi.useRealTimers();
  });
});
