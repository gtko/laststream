// Gestionnaire global des clics et du clavier (ui/events) : défilement, réglages TV, biographie,
// rappels de sortie, repli d'image, navigation au clavier dans une fiche, grille TV.
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { state } from '../src/ui/state.js';

let onNavKey: (e: KeyboardEvent) => boolean;

const detail = () => document.getElementById('detail') as HTMLElement;
const click = (el: Element) => el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));

beforeAll(async () => {
  const html = fs.readFileSync(path.resolve(__dirname, '../index.html'), 'utf8');
  document.body.innerHTML = html.slice(html.indexOf('<body>') + 6, html.indexOf('</body>')).replace(/<script[\s\S]*?<\/script>/g, '');
  window.scrollTo = () => undefined;
  detail().hidden = false;
  ({ onNavKey } = await import('../src/ui/events'));
});

afterEach(() => {
  detail().innerHTML = '';
  localStorage.clear();
  vi.restoreAllMocks();
});

describe('clics délégués', () => {
  it('[data-scroll] fait défiler jusqu’à la cible', () => {
    detail().innerHTML = '<button data-scroll="cible">Aller</button><section id="cible"></section>';
    const target = document.getElementById('cible') as HTMLElement;
    target.scrollIntoView = vi.fn();
    click(detail().querySelector('[data-scroll]')!);
    expect(target.scrollIntoView).toHaveBeenCalledOnce();
  });

  it('[data-tvsettings] ouvre et ferme le panneau des réglages TV', () => {
    detail().innerHTML = '<button data-tvsettings aria-expanded="false">Réglages</button><div id="tv-settings" hidden><input type="text" id="tv-url"></div>';
    const btn = detail().querySelector('[data-tvsettings]')!;
    const box = document.getElementById('tv-settings') as HTMLElement;
    click(btn);
    expect(box.hidden).toBe(false);
    expect(btn.getAttribute('aria-expanded')).toBe('true');
    expect(document.activeElement?.id).toBe('tv-url');
    click(btn);
    expect(box.hidden).toBe(true);
  });

  it('[data-bio] déplie la biographie', () => {
    detail().innerHTML = '<p id="pp-bio" class="is-clamped"></p><button data-bio aria-expanded="false">Lire</button>';
    click(detail().querySelector('[data-bio]')!);
    expect(document.getElementById('pp-bio')!.classList.contains('is-clamped')).toBe(false);
  });

  it('[data-remind] active le rappel de sortie de la fiche', () => {
    state.ficheKey = 'movie:42';
    detail().innerHTML = '<button data-remind aria-pressed="false">Me rappeler</button>';
    const btn = detail().querySelector('[data-remind]')!;
    click(btn);
    expect(btn.getAttribute('aria-pressed')).toBe('true');
    expect(JSON.parse(localStorage.getItem('ls_remind') || '[]')).toContain('movie:42');
  });

  it('[data-remindkey] active le rappel d’un titre de la frise', () => {
    detail().innerHTML = '<button data-remindkey="tv:7" aria-pressed="false"></button>';
    const btn = detail().querySelector<HTMLElement>('[data-remindkey]')!;
    click(btn);
    expect(btn.getAttribute('aria-pressed')).toBe('true');
    expect(btn.dataset.tip).toBeTruthy();
    expect(JSON.parse(localStorage.getItem('ls_remind') || '[]')).toContain('tv:7');
  });
});

describe('repli des images', () => {
  it('laisse les tuiles de collections gérer leur propre repli', () => {
    detail().innerHTML = '<div class="ct"><img class="logo-img" alt="Logo"></div>';
    const img = detail().querySelector('img')!;
    img.dispatchEvent(new Event('error')); // écouteur en capture sur document
    expect(detail().querySelector('img.logo-img')).not.toBeNull();
  });
});

describe('navigation au clavier dans une fiche', () => {
  it('flèche horizontale hors de la fiche : focus sur Lecture', () => {
    detail().innerHTML = '<button data-play>Lecture</button>';
    (document.activeElement as HTMLElement | null)?.blur();
    expect(onNavKey(new KeyboardEvent('keydown', { key: 'ArrowRight' }))).toBe(true);
    expect(document.activeElement).toBe(detail().querySelector('[data-play]'));
  });

  it('flèche droite dans une rangée : élément suivant', () => {
    detail().innerHTML = '<div data-nav><button id="a">A</button><button id="b">B</button></div>';
    for (const b of detail().querySelectorAll('button')) b.getClientRects = () => [{}] as unknown as DOMRectList;
    (document.getElementById('a') as HTMLElement).focus();
    expect(onNavKey(new KeyboardEvent('keydown', { key: 'ArrowRight' }))).toBe(true);
    expect(document.activeElement?.id).toBe('b');
  });
});

describe('grille TV et formulaires', () => {
  it('double-clic ou Entrée sur un programme sans chaîne connue : rien ne s’ouvre', () => {
    detail().innerHTML = '<div data-tvprog="inconnue|0" tabindex="0">Prog</div>';
    const cell = detail().querySelector<HTMLElement>('[data-tvprog]')!;
    cell.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    cell.focus();
    cell.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    expect(document.getElementById('tv-player')?.hidden ?? true).toBe(true);
  });

  it('clic sur un programme : détail au bureau, lancement de la chaîne en TV (le détail suit le focus)', () => {
    detail().innerHTML = '<div id="tv-detail"><p>indice</p></div><button data-tvprog="inconnue|0">Prog</button>';
    const cell = detail().querySelector<HTMLElement>('[data-tvprog]')!;
    cell.click(); // bureau : showProg, sans chaîne connue le détail ne change pas
    expect(detail().querySelector('#tv-detail')!.textContent).toBe('indice');
    document.documentElement.dataset.device = 'tv';
    try {
      cell.click(); // TV : lecture, rien ne s'ouvre sans chaîne connue
      expect(document.getElementById('tv-player')?.hidden ?? true).toBe(true);
    } finally {
      delete document.documentElement.dataset.device;
    }
  });

  it('choix du type de source TV : affiche le bon bloc', () => {
    detail().innerHTML = '<input type="radio" name="ttype" value="m3u"><div data-ttype="m3u" hidden></div><div data-ttype="xtream"></div>';
    const r = detail().querySelector<HTMLInputElement>('input')!;
    r.checked = true;
    r.dispatchEvent(new Event('change', { bubbles: true }));
    expect(detail().querySelector<HTMLElement>('[data-ttype="m3u"]')!.hidden).toBe(false);
    expect(detail().querySelector<HTMLElement>('[data-ttype="xtream"]')!.hidden).toBe(true);
  });
});
