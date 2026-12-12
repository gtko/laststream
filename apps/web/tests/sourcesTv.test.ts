// Réglages › Sources à la télécommande (ui/sourcesTv.ts) : une ligne = un arrêt, OK ouvre ses actions, « Déplacer » prend
// la ligne (▲ ▼ la déplacent, OK ou Retour la posent). Sur ordinateur, rien ne change.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ detail: null as unknown as HTMLElement, layers: [] as Array<() => void> }));

vi.mock('../src/ui/dom', () => {
  const el = document.createElement('div');
  h.detail = el;
  return { detailEl: el, toast: vi.fn() };
});
vi.mock('../src/ui/backStack', () => ({
  pushLayer: (close: () => void) => {
    h.layers.push(close);
    return () => { const i = h.layers.indexOf(close); if (i >= 0) h.layers.splice(i, 1); };
  },
}));

vi.mock('../src/ui/ctxmenu', () => ({ ctxTarget: () => null }));
vi.mock('../src/ui/ctxProbe', () => ({ hasCtxMenu: () => false }));

import { closeRowMenu, drop, grabbedKey, openRowMenu, placeUnder, rowActions, rowAttrs } from '../src/ui/sourcesTv';
import { legendFor } from '../src/ui/keyLegend';

const flush = () => new Promise((r) => setTimeout(r, 0));
const key = (el: Element, k: string) => el.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }));
const menu = () => document.querySelector<HTMLElement>('.src-tvmenu');
const labels = () => Array.from(menu()?.querySelectorAll('[data-src-act]') ?? []).map((b) => b.textContent);
const row = (k: string) => h.detail.querySelector<HTMLElement>('[data-srckey="' + k + '"] [data-src-row]') as HTMLElement;

/** Ligne d'extension comme la dessine settings-sources.ts : interrupteur, menu « … » d'origine. */
function card(k: string, name: string, on: boolean, cfg = true): string {
  return '<div class="src-card" data-srcid="s' + k + '" data-srckey="' + k + '"><div class="src-head"' + rowAttrs(name, on) + '>' +
    '<strong class="src-name">' + name + '</strong>' +
    '<button type="button" class="set-switch" role="switch" data-src-enabled aria-checked="' + on + '"></button>' +
    '<span class="ep-menu-wrap"><button class="src-more" data-src-menu>…</button><span class="ep-menu" role="menu" hidden>' +
    '<button type="button" role="menuitem" data-src-edit>Modifier</button>' +
    (cfg ? '<button type="button" role="menuitem" data-src-open-config>Ouvrir la configuration</button>' : '') +
    '<button type="button" role="menuitem" data-src-copy>Copier l’URL</button>' +
    '<button type="button" role="menuitem" data-src-up>Monter</button><button type="button" role="menuitem" data-src-down>Descendre</button>' +
    '<button type="button" role="menuitem" data-src-toggle>Désactiver</button>' +
    '<button type="button" role="menuitem" data-src-remove>Retirer</button></span></span></div></div>';
}

/** Monter / Descendre d'origine : réordonnent la liste puis la redessinent (comme applyOrder). */
let order: string[] = [];
function paint(): void {
  const box = h.detail.querySelector('#set-sources') as HTMLElement;
  box.innerHTML = order.map((k) => card(k, 'Source ' + k, k !== 'b')).join('');
}

beforeEach(() => {
  document.documentElement.dataset.device = 'tv';
  document.body.innerHTML = '';
  document.body.append(h.detail);
  h.layers.length = 0;
  vi.spyOn(history, 'back').mockImplementation(() => { h.layers.pop()?.(); });
  h.detail.innerHTML = '<div class="set-page"><button data-set-test="sources">Vérifier</button><div id="set-sources"></div></div>';
  order = ['a', 'b', 'c'];
  paint();
  h.detail.addEventListener('click', onOriginal);
});

afterEach(() => {
  closeRowMenu();
  drop();
  h.detail.removeEventListener('click', onOriginal);
  delete document.documentElement.dataset.device;
  vi.restoreAllMocks();
});

const clicked: string[] = [];
function onOriginal(e: Event): void {
  const t = e.target as Element;
  const k = (t.closest('.src-card') as HTMLElement | null)?.dataset.srckey ?? '';
  const i = order.indexOf(k);
  if (t.matches('[data-src-up]') && i > 0) { order.splice(i - 1, 0, ...order.splice(i, 1)); paint(); }
  else if (t.matches('[data-src-down]') && i < order.length - 1) { order.splice(i + 1, 0, ...order.splice(i, 1)); paint(); }
  else if (t.matches('[data-src-remove]')) { order = order.filter((x) => x !== k); paint(); }
  else if (t.matches('[data-src-enabled], [data-src-edit], [data-src-open-config]')) clicked.push(k + ':' + Object.keys((t as HTMLElement).dataset)[0]);
}

describe('ligne de source en TV', () => {
  it('ordinateur : aucun attribut, la ligne garde ses petites commandes', () => {
    delete document.documentElement.dataset.device;
    expect(rowAttrs('Lumio', true)).toBe('');
  });

  it('TV : un seul arrêt nommé avec son état (texte échappé)', () => {
    const attrs = rowAttrs('A "B" <c>', false);
    expect(attrs).toContain('tabindex="0"');
    expect(attrs).toContain('data-src-row');
    expect(attrs).toContain('aria-label="A &quot;B&quot; &lt;c&gt;, désactivée"');
  });

  it('actions : état, Configurer, Déplacer, puis le menu d’origine sans Monter / Descendre / Copier', () => {
    const c = h.detail.querySelector('[data-srckey="a"]') as HTMLElement;
    expect(rowActions(c).map((a) => a.label)).toEqual(['Désactiver', 'Configurer', 'Déplacer', 'Modifier', 'Retirer']);
    const off = h.detail.querySelector('[data-srckey="b"]') as HTMLElement;
    expect(rowActions(off)[0]?.label).toBe('Activer');
  });

  it('une seule source : pas de « Déplacer »', () => {
    order = ['a'];
    paint();
    expect(rowActions(h.detail.querySelector('[data-srckey="a"]') as HTMLElement).map((a) => a.id)).not.toContain('move');
  });

  it('OK ouvre le menu à côté de la ligne, nommé ; ▲ ▼ bouclent ; l’action rejoue le bouton d’origine et rend le focus à la ligne', async () => {
    clicked.length = 0;
    row('a').focus();
    key(row('a'), 'Enter');
    expect(menu()!.querySelector('.ctx-tvhead')?.textContent).toBe('Source a');
    expect(labels()).toEqual(['Désactiver', 'Configurer', 'Déplacer', 'Modifier', 'Retirer']);
    const first = document.activeElement as HTMLElement;
    expect(first.textContent).toBe('Désactiver');
    key(first, 'ArrowUp');
    expect(document.activeElement?.textContent).toBe('Retirer');
    key(document.activeElement as HTMLElement, 'ArrowDown');
    key(document.activeElement as HTMLElement, 'ArrowLeft'); // une seule colonne : rien
    expect(document.activeElement?.textContent).toBe('Désactiver');
    key(document.activeElement as HTMLElement, 'ArrowDown');
    (document.activeElement as HTMLElement).click(); // Configurer
    expect(menu()).toBeNull();
    expect(clicked).toEqual(['a:srcOpenConfig']);
    await flush();
    expect(document.activeElement).toBe(row('a'));
  });

  it('Retour ferme le menu (par l’historique) et rend le focus à la ligne', () => {
    row('c').focus();
    key(row('c'), 'Enter');
    expect(h.layers.length).toBe(1);
    key(document.activeElement as HTMLElement, 'Escape');
    expect(menu()).toBeNull();
    expect(h.layers.length).toBe(0);
    expect(document.activeElement).toBe(row('c'));
  });

  it('clic sur la ligne (télécommande téléphone) ouvre aussi le menu ; un clic sur un bouton de la ligne, non', () => {
    row('b').click();
    expect(menu()).not.toBeNull();
    closeRowMenu();
    (row('b').querySelector('.set-switch') as HTMLElement).click();
    expect(menu()).toBeNull();
  });

  it('Retirer : le focus passe à la ligne suivante restante', async () => {
    row('a').focus();
    openRowMenu(row('a'));
    (menu()!.querySelector('[data-src-act]:last-of-type') as HTMLElement).click();
    expect(order).toEqual(['b', 'c']);
    await flush();
    expect(document.activeElement).toBe(row('b'));
  });

  it('activer / désactiver met à jour le nom lu de la ligne', async () => {
    const sw = row('a').querySelector('.set-switch') as HTMLElement;
    sw.addEventListener('click', () => sw.setAttribute('aria-checked', 'false'));
    openRowMenu(row('a'));
    (menu()!.querySelector('[data-src-act="toggle"]') as HTMLElement).click();
    await flush();
    expect(row('a').getAttribute('aria-label')).toBe('Source a, désactivée');
  });

  it('« Modifier » laisse le focus dans le champ ouvert', async () => {
    h.detail.querySelector('[data-srckey="a"]')?.insertAdjacentHTML('beforeend', '<input id="f">');
    h.detail.querySelector('[data-srckey="a"] [data-src-edit]')?.addEventListener('click', () => (h.detail.querySelector('#f') as HTMLElement).focus());
    openRowMenu(row('a'));
    (menu()!.querySelector('[data-src-act]:nth-of-type(4)') as HTMLElement).click();
    await flush();
    expect(document.activeElement?.id).toBe('f');
  });

  it('Déplacer : ▲ ▼ font monter / descendre, ← → avalées, OK pose ; la légende suit', () => {
    row('a').focus();
    openRowMenu(row('a'));
    (menu()!.querySelector('[data-src-act="move"]') as HTMLElement).click();
    expect(grabbedKey()).toBe('a');
    expect(row('a').closest('.src-card')?.classList.contains('is-grabbed')).toBe(true);
    expect(legendFor(row('a'), 'tv').map((e) => e.label)).toEqual(['Déplacer', 'Poser']);
    key(row('a'), 'ArrowDown');
    expect(order).toEqual(['b', 'a', 'c']);
    expect(document.activeElement).toBe(row('a'));
    expect(row('a').getAttribute('aria-pressed')).toBe('true');
    const side = new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true });
    row('a').dispatchEvent(side);
    expect(side.defaultPrevented).toBe(true);
    key(row('a'), 'ArrowUp');
    key(row('a'), 'ArrowUp');
    expect(order).toEqual(['a', 'b', 'c']);
    key(row('a'), 'Enter');
    expect(grabbedKey()).toBeNull();
    expect(row('a').closest('.src-card')?.classList.contains('is-grabbed')).toBe(false);
    expect(legendFor(row('a'), 'tv').map((e) => e.label)).toEqual(['Actions', 'Retour']);
  });

  it('Retour pose aussi la ligne prise ; sur une autre ligne, les touches passent', () => {
    openRowMenu(row('c'));
    (menu()!.querySelector('[data-src-act="move"]') as HTMLElement).click();
    const other = new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true });
    row('a').dispatchEvent(other);
    expect(other.defaultPrevented).toBe(false);
    key(row('c'), 'Backspace');
    expect(grabbedKey()).toBeNull();
    const tab = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true });
    row('c').dispatchEvent(tab);
    expect(tab.defaultPrevented).toBe(false);
  });

  it('ordinateur : Entrée et clic sur la ligne ne font rien de plus', () => {
    delete document.documentElement.dataset.device;
    key(row('a'), 'Enter');
    row('a').click();
    expect(menu()).toBeNull();
  });

  it('menu sous la ligne, calé à droite ; au-dessus s’il touche la légende', () => {
    const m = document.createElement('div');
    Object.defineProperty(m, 'offsetWidth', { value: 300 });
    Object.defineProperty(m, 'offsetHeight', { value: 200 });
    Object.defineProperty(window, 'innerHeight', { value: 720, configurable: true });
    Object.defineProperty(window, 'innerWidth', { value: 1280, configurable: true });
    placeUnder(m, new DOMRect(400, 100, 800, 60));
    expect([m.style.left, m.style.top]).toEqual(['900px', '168px']);
    placeUnder(m, new DOMRect(400, 500, 800, 60));
    expect(m.style.top).toBe('292px');
  });

  it('changer de page ferme le menu', () => {
    openRowMenu(row('a'));
    window.dispatchEvent(new HashChangeEvent('hashchange'));
    expect(menu()).toBeNull();
  });
});
