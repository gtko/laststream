// Page Recherche en mode TV dans jsdom : clavier à l'écran, vrai clavier, clavier système de la TV.
import fs from 'node:fs';
import path from 'node:path';
import { beforeAll, describe, expect, it, vi } from 'vitest';

const queries: string[] = [];

function mockFetch(url: string): Response {
  const u = new URL(url, 'http://localhost');
  if (u.pathname.endsWith('/search/multi')) queries.push(u.searchParams.get('query') ?? '');
  return new Response(JSON.stringify({ results: [], total_pages: 1 }), { status: 200 });
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const input = () => document.querySelector<HTMLInputElement>('#search-input')!;
const key = (k: string) => document.querySelector<HTMLButtonElement>('[data-tvs-key="' + k + '"]')!;
const press = (el: Element, k: string) => {
  const e = new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true });
  el.dispatchEvent(e);
  return e;
};

let showSearch: () => void;

beforeAll(async () => {
  const html = fs.readFileSync(path.resolve(__dirname, '../index.html'), 'utf8');
  document.body.innerHTML = html.slice(html.indexOf('<body>') + 6, html.indexOf('</body>')).replace(/<script[\s\S]*?<\/script>/g, '');
  document.getElementById('detail')!.hidden = false;
  document.documentElement.dataset.device = 'tv';
  localStorage.setItem('laststream.lastaddon', JSON.stringify({ base: 'http://localhost:7000', config: 'CFG' }));
  vi.stubGlobal('fetch', vi.fn(async (url: string) => mockFetch(String(url))));
  window.scrollTo = () => undefined;
  ({ showSearch } = await import('../src/ui/search.js'));
});

describe('recherche en mode TV', () => {
  it('affiche le clavier à gauche, sans barre du haut, focus sur la première touche', () => {
    showSearch();
    expect(document.querySelector('.search-root.is-tvs .tvs .tvs-kb #search-input')).not.toBeNull();
    expect(document.querySelector('.search-topbar')).toBeNull();
    expect(input().readOnly).toBe(true);
    expect(input().tabIndex).toBe(-1);
    expect(document.activeElement).toBe(key('a'));
  });

  it('bas depuis le champ : la page ne l’envoie pas vers les résultats (il reste à la colonne du clavier)', () => {
    const body = document.querySelector('#search-body')!;
    const res = document.createElement('div');
    res.dataset.nav = '';
    res.innerHTML = '<button type="button">raipo</button>';
    res.querySelector('button')!.getClientRects = () => [DOMRect.fromRect({ width: 80, height: 40 })] as unknown as DOMRectList;
    body.append(res);
    input().focus();
    const e = press(input(), 'ArrowDown');
    res.remove();
    expect(e.defaultPrevented).toBe(false);
    expect(document.activeElement).toBe(input());
  });

  it('tape au clavier à l’écran et lance la recherche', async () => {
    key('n').click();
    key('u').click();
    key('space').click();
    key('2').click();
    expect(input().value).toBe('nu 2');
    key('back').click();
    expect(input().value).toBe('nu ');
    await wait(400);
    expect(queries.at(-1)).toBe('nu');
  });

  it('reprend un vrai clavier hors du champ, Retour arrière n’en sort pas', () => {
    const a = key('a');
    a.focus();
    expect(press(a, 'I').defaultPrevented).toBe(true);
    expect(input().value).toBe('nu i');
    expect(press(a, 'Backspace').defaultPrevented).toBe(true);
    expect(input().value).toBe('nu ');
    // Espace sur une touche : c'est son clic, pas une frappe.
    expect(press(a, ' ').defaultPrevented).toBe(false);
    expect(press(a, 'ArrowRight').defaultPrevented).toBe(false);
  });

  it('vide la requête d’un coup', async () => {
    key('clear').click();
    expect(input().value).toBe('');
    await wait(50);
    expect(press(key('a'), 'Backspace').defaultPrevented).toBe(false);
  });

  it('ouvre le clavier de la TV le temps de la saisie', () => {
    document.querySelector<HTMLButtonElement>('[data-tvs-voice]')!.click();
    expect(input().readOnly).toBe(false);
    expect(document.activeElement).toBe(input());
    input().blur();
    expect(input().readOnly).toBe(true);
  });

  it('propose le clavier du téléphone : bouton sous le champ, panneau QR sur la recherche', async () => {
    const phone = document.querySelector<HTMLButtonElement>('[data-tvs-phone]')!;
    expect(phone.closest('[data-tv-input-scope]')?.querySelector('[data-tv-input-target]')).toBe(input());
    phone.click();
    await vi.waitFor(() => expect(document.querySelector('.tvin')).not.toBeNull());
    expect(document.querySelector('[data-tvin-title]')?.textContent).toBe('Rechercher un film, une série ou une personnalité');
    (await import('../src/ui/tvInputPanel')).closeTvInputPanel();
    expect(document.querySelector('.tvin')).toBeNull();
  });
});
