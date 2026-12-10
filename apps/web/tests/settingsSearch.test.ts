// Recherche dans les Réglages : filtre les lignes de tous les panneaux, ouvre le résultat choisi.
import { describe, expect, it, vi } from 'vitest';

import { bindSettingsSearch } from '../src/ui/settingsSearch';

function mount() {
  const root = document.createElement('div');
  const row = (label: string, desc: string) => '<div class="set-row"><span class="set-row-l">' + label + '</span><span class="set-row-d">' + desc + '</span></div>';
  root.innerHTML = '<input data-set-find><div data-set-results hidden></div><ul class="set-nav-list"></ul>' +
    '<section class="set-panel" data-cat="playback"><h2>Lecture</h2>' + row('Passer le générique', 'Saute l’intro.') + row('Qualité', 'Plafond de résolution.') + '<div class="set-row"></div></section>' +
    '<section class="set-panel" data-cat="audio"><h2>Langues</h2>' + row('Sous-titres', 'Qualité des pistes.') + '</section>';
  document.body.append(root);
  return root;
}
const type = (root: HTMLElement, value: string) => {
  const input = root.querySelector<HTMLInputElement>('[data-set-find]')!;
  input.value = value;
  input.dispatchEvent(new Event('input', { bubbles: true }));
  return input;
};
const hits = (root: HTMLElement) => Array.from(root.querySelectorAll<HTMLElement>('[data-set-hit]')).map((b) => b.textContent);
const key = (el: Element, k: string) => { const e = new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }); el.dispatchEvent(e); return e; };

describe('recherche dans les Réglages', () => {
  it('sans accents ni casse ; le libellé passe avant la description ; tous les mots doivent y être', () => {
    const root = mount();
    bindSettingsSearch(root, vi.fn());
    type(root, 'GENERIQUE');
    expect(hits(root)).toEqual(['Passer le génériqueLecture']);
    type(root, 'qualite');
    expect(hits(root)).toEqual(['QualitéLecture', 'Sous-titresLangues']);
    type(root, 'passer intro');
    expect(hits(root)).toEqual(['Passer le génériqueLecture']);
    type(root, 'rien du tout');
    expect(hits(root)).toEqual([]);
    expect(root.querySelector('.set-find-0')!.textContent).toBe('Aucun réglage ne correspond.');
    expect(root.querySelector<HTMLElement>('.set-nav-list')!.hidden).toBe(true);
    type(root, '  ');
    expect(root.querySelector<HTMLElement>('[data-set-results]')!.hidden).toBe(true);
    expect(root.querySelector<HTMLElement>('.set-nav-list')!.hidden).toBe(false);
    root.remove();
  });

  it('Entrée ouvre le premier résultat, un clic celui choisi, Échap vide le champ', () => {
    const root = mount();
    const open = vi.fn();
    bindSettingsSearch(root, open);
    const input = type(root, 'qualite');
    expect(key(input, 'Enter').defaultPrevented).toBe(true);
    expect(open).toHaveBeenLastCalledWith('playback', root.querySelectorAll('.set-row')[1]);
    expect(input.value).toBe('');
    expect(key(input, 'Enter').defaultPrevented).toBe(false); // plus de résultat
    expect(key(input, 'Escape').defaultPrevented).toBe(false); // champ vide : Échap garde son rôle habituel
    type(root, 'qualite');
    root.querySelectorAll<HTMLElement>('[data-set-hit]')[1]!.click();
    expect(open).toHaveBeenLastCalledWith('audio', root.querySelector('[data-cat="audio"] .set-row'));
    type(root, 'sous');
    expect(key(input, 'Escape').defaultPrevented).toBe(true);
    expect(input.value).toBe('');
    expect(hits(root)).toEqual([]);
    root.querySelector('[data-set-results]')!.remove();
    type(root, 'sous'); // page en cours de rendu : rien à afficher, pas d'erreur
    root.remove();
  });
});
