// Menu d'actions en sections (2026-12-12) : action principale en tête, entrées rangées sous des titres, coche sur l'état actif.
import { describe, expect, it } from 'vitest';
import { fitColumns, groupItems, hideLabels, nearestInMenu, sectionOf, sectionsHTML } from '../src/ui/ctxSections';

const ids = (ss: string[]) => ss.map((id) => ({ id, label: id }));
function render(html: string): HTMLElement {
  const m = document.createElement('div');
  m.innerHTML = html;
  return m;
}

describe('sections du menu', () => {
  it('range par section dans un ordre fixe, l’action principale à part', () => {
    const g = groupItems(ids(['play', 'info', 'later', 'share', 'seen', 'rate', 'hide', 'odd']));
    expect(g.map((s) => [s.id, s.items.map((i) => i.id)])).toEqual([
      ['watch', ['info']], ['lists', ['later', 'seen']], ['together', ['share']], ['opinion', ['rate', 'hide']], ['more', ['odd']],
    ]);
    expect(sectionOf('inconnu')).toBe('more');
  });

  it('menu long : bouton principal, titres de section, coche sur ce qui est déjà fait', () => {
    const m = render(sectionsHTML([...ids(['play', 'info', 'trailer']), { id: 'lib', label: 'Retirer', on: true }, { id: 'later', label: 'Ajouter', on: false }, ...ids(['share', 'rate'])]));
    expect(m.querySelector('.ctx-primary')?.getAttribute('data-ctx')).toBe('play');
    expect(Array.from(m.querySelectorAll('.ctx-sec')).map((e) => e.textContent)).toEqual(['Regarder', 'Mes listes', 'Avec d’autres', 'Mon avis']);
    const lib = m.querySelector('[data-ctx="lib"]')!;
    expect(lib.getAttribute('role')).toBe('menuitemcheckbox');
    expect(lib.getAttribute('aria-checked')).toBe('true');
    expect(lib.classList.contains('is-on')).toBe(true);
    expect(m.querySelector('[data-ctx="later"]')!.getAttribute('aria-checked')).toBe('false');
    expect(m.querySelector('[data-ctx="info"]')!.getAttribute('role')).toBe('menuitem');
  });

  it('menu court : pas de titres, de simples séparateurs', () => {
    const m = render(sectionsHTML(ids(['resume', 'remove'])));
    expect(m.querySelector('.ctx-sec')).toBeNull();
    expect(m.querySelector('.ctx-primary')?.getAttribute('data-ctx')).toBe('resume');
    expect(m.querySelectorAll('.ctx-sep').length).toBe(1);
  });

  it('libellés échappés', () => {
    expect(sectionsHTML([{ id: 'x', label: '<b>' }])).toContain('&lt;b&gt;');
  });

  it('deux colonnes en TV dès 3 sections', () => {
    const m = render(sectionsHTML(ids(['play', 'info', 'later', 'share', 'rate'])));
    fitColumns(m, false);
    expect(m.classList.contains('is-cols')).toBe(false);
    fitColumns(m, true);
    expect(m.classList.contains('is-cols')).toBe(true);
  });

  it('flèches : l’entrée la plus proche dans la direction', () => {
    const box = (x: number, y: number) => {
      const b = document.createElement('button');
      b.getBoundingClientRect = () => ({ left: x, top: y, width: 100, height: 40, right: x + 100, bottom: y + 40, x, y, toJSON: () => ({}) }) as DOMRect;
      return b;
    };
    const [a, b, c, d] = [box(0, 0), box(0, 50), box(120, 0), box(120, 50)];
    const all = [a, b, c, d];
    expect(nearestInMenu(all, a, 'ArrowRight')).toBe(c);
    expect(nearestInMenu(all, a, 'ArrowDown')).toBe(b);
    expect(nearestInMenu(all, d, 'ArrowLeft')).toBe(b);
    expect(nearestInMenu(all, a, 'ArrowUp')).toBeNull();
    expect(nearestInMenu(all, a, 'Enter')).toBeNull();
  });

  it('« Ne plus jamais proposer » : libellé explicite et ligne d’explication', () => {
    expect(hideLabels(false).label).toBe('Ne plus jamais proposer');
    expect(hideLabels(true).label).toBe('Proposer à nouveau');
    const m = render(sectionsHTML([{ id: 'hide', ...hideLabels(false) }]));
    expect(m.querySelector('.ctx-sub')?.textContent).toBe('Disparaît de l’accueil, des recommandations et de « Ce soir ? »');
  });
});
