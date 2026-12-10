// Liste déroulante avec recherche (pays et langue des chaînes TV) : filtre sans accents, ouverture, clavier, choix.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { closeSelect, filterOptions, fold, openSelect, searchSelectHTML, type SsOption } from '../src/ui/searchSelect';

const COUNTRIES: SsOption[] = [
  { id: 'FR', label: 'France · FR', count: 427 },
  { id: 'US', label: 'États-Unis · US', count: 1520 },
  { id: 'DE', label: 'Allemagne · DE', count: 310 },
  { id: 'GB', label: 'Royaume-Uni · GB', count: 280 },
];

const $ = <T extends Element = HTMLElement>(sel: string) => document.querySelector(sel) as T;
const root = () => $('[data-sel]');
const hidden = () => $<HTMLInputElement>('input[name="country"]');
const search = () => $<HTMLInputElement>('[data-sel-q]');
const options = () => Array.from(document.querySelectorAll('[role="option"]')) as HTMLElement[];
const opt = (i: number) => options()[i] as HTMLElement;
const key = (el: Element, k: string, extra: KeyboardEventInit = {}) =>
  el.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...extra }));
const type = (v: string) => { search().value = v; search().dispatchEvent(new Event('input', { bubbles: true })); };

describe('filterOptions', () => {
  it('ignore accents et casse, cherche aussi le code', () => {
    expect(fold('  États ')).toBe('etats');
    expect(filterOptions(COUNTRIES, 'etats').map((o) => o.id)).toEqual(['US']);
    expect(filterOptions(COUNTRIES, 'de').map((o) => o.id)).toEqual(['DE']);
    expect(filterOptions(COUNTRIES, '').length).toBe(4);
  });

  it('ceux qui commencent par la recherche passent devant', () => {
    expect(filterOptions(COUNTRIES, 'a').map((o) => o.id)).toEqual(['DE', 'FR', 'US', 'GB']);
  });

  it('tous les mots doivent être présents', () => {
    expect(filterOptions(COUNTRIES, 'royaume gb').map((o) => o.id)).toEqual(['GB']);
    expect(filterOptions(COUNTRIES, 'royaume fr')).toEqual([]);
  });
});

describe('searchSelectHTML', () => {
  let changes: string[];
  beforeEach(() => {
    document.body.innerHTML = '<form id="f">' + searchSelectHTML('country', 'Pays', COUNTRIES, 'fr', 'Tous les pays') + '</form>';
    changes = [];
    $('#f').addEventListener('change', (e) => changes.push((e.target as HTMLInputElement).value));
  });

  it('affiche la valeur actuelle, liste fermée', () => {
    expect(hidden().value).toBe('FR');
    expect($('.sel-val').textContent).toBe('France · FR (427)');
    expect($('[data-sel-pop]').hidden).toBe(true);
    expect($('[data-sel-trig]').getAttribute('aria-expanded')).toBe('false');
  });

  it('valeur absente : « tous »', () => {
    document.body.innerHTML = searchSelectHTML('country', 'Pays', COUNTRIES, '', 'Tous les pays');
    expect(hidden().value).toBe('');
    expect($('.sel-val').textContent).toBe('Tous les pays');
  });

  it('le clic ouvre la liste, « tous » en premier, la valeur actuelle cochée et active', () => {
    $<HTMLButtonElement>('[data-sel-trig]').click();
    expect($('[data-sel-pop]').hidden).toBe(false);
    expect(document.activeElement).toBe(search());
    expect(options().map((o) => o.textContent)).toEqual(['Tous les pays', 'France · FR427', 'États-Unis · US1520', 'Allemagne · DE310', 'Royaume-Uni · GB280']);
    expect(opt(1).getAttribute('aria-selected')).toBe('true');
    expect(search().getAttribute('aria-activedescendant')).toBe(opt(1).id);
  });

  it('recherche puis Entrée : choisit, ferme, émet change', () => {
    openSelect(root());
    type('etat');
    expect(options().map((o) => o.dataset.selOpt)).toEqual(['0']);
    key(search(), 'Enter');
    expect(hidden().value).toBe('US');
    expect($('.sel-val').textContent).toBe('États-Unis · US (1520)');
    expect($('[data-sel-pop]').hidden).toBe(true);
    expect(changes).toEqual(['US']);
    expect(document.activeElement).toBe($('[data-sel-trig]'));
  });

  it('rien trouvé : message', () => {
    openSelect(root());
    type('zzz');
    expect(options()).toHaveLength(0);
    expect($('.sel-empty').hidden).toBe(false);
    expect($('.sel-empty').textContent).toContain('zzz');
  });

  it('flèches, Début et Fin déplacent l’option active ; Échap ferme sans rien changer', () => {
    openSelect(root());
    key(search(), 'ArrowDown');
    expect(opt(2).classList.contains('is-act')).toBe(true);
    key(search(), 'ArrowUp');
    key(search(), 'ArrowUp');
    expect(opt(0).classList.contains('is-act')).toBe(true);
    key(search(), 'ArrowUp');
    expect(opt(4).classList.contains('is-act')).toBe(true);
    key(search(), 'Home');
    expect(opt(0).classList.contains('is-act')).toBe(true);
    key(search(), 'End');
    expect(opt(4).classList.contains('is-act')).toBe(true);
    const esc = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
    search().dispatchEvent(esc);
    expect(esc.defaultPrevented).toBe(true);
    expect($('[data-sel-pop]').hidden).toBe(true);
    expect(changes).toEqual([]);
  });

  it('clic sur une option : choisit « tous » ; même valeur : pas de change', () => {
    openSelect(root());
    opt(1).click();
    expect(changes).toEqual([]);
    openSelect(root());
    opt(0).click();
    expect(hidden().value).toBe('');
    expect($('.sel-val').textContent).toBe('Tous les pays');
    expect(changes).toEqual(['']);
  });

  it('Alt+Bas ouvre ; clic dehors ferme ; Tab ferme', () => {
    key($('[data-sel-trig]'), 'ArrowDown', { altKey: true });
    expect($('[data-sel-pop]').hidden).toBe(false);
    document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    expect($('[data-sel-pop]').hidden).toBe(true);
    openSelect(root());
    key(search(), 'Tab');
    expect($('[data-sel-pop]').hidden).toBe(true);
    closeSelect(root(), false);
  });

  it('un second clic sur le bouton referme ; la perte du focus aussi', async () => {
    $<HTMLButtonElement>('[data-sel-trig]').click();
    $<HTMLButtonElement>('[data-sel-trig]').click();
    expect($('[data-sel-pop]').hidden).toBe(true);
    document.body.insertAdjacentHTML('beforeend', '<button id="out">x</button>');
    openSelect(root());
    $<HTMLButtonElement>('#out').focus();
    search().dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
    await vi.waitFor(() => expect($('[data-sel-pop]').hidden).toBe(true));
  });
});
