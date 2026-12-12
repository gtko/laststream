// Page Recherche sur ordinateur large : même mise en page que la TV (champ et récentes à gauche, résultats à droite), sans clavier à l'écran.
import fs from 'node:fs';
import path from 'node:path';
import { beforeAll, describe, expect, it, vi } from 'vitest';

let showSearch: () => void;

beforeAll(async () => {
  const html = fs.readFileSync(path.resolve(__dirname, '../index.html'), 'utf8');
  document.body.innerHTML = html.slice(html.indexOf('<body>') + 6, html.indexOf('</body>')).replace(/<script[\s\S]*?<\/script>/g, '');
  document.getElementById('detail')!.hidden = false;
  localStorage.setItem('laststream.lastaddon', JSON.stringify({ base: 'http://localhost:7000', config: 'CFG' }));
  localStorage.setItem('laststream.search.recent', JSON.stringify(['nuit polaire', 'phare']));
  vi.stubGlobal('matchMedia', (q: string) => ({ matches: q.includes('min-width'), media: q, addEventListener() {}, removeEventListener() {} }));
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ results: [], total_pages: 1 }), { status: 200 })));
  window.scrollTo = () => undefined;
  ({ showSearch } = await import('../src/ui/search.js'));
});

describe('recherche au bureau, écran large', () => {
  it('met le champ et les recherches récentes dans la colonne de gauche', () => {
    showSearch();
    const input = document.querySelector<HTMLInputElement>('.search-root.is-side:not(.is-tvs) .tvs-desk #search-input')!;
    expect(input).not.toBeNull();
    expect(input.readOnly).toBe(false);
    expect(document.activeElement).toBe(input);
    expect(document.querySelector('[data-tvs-key]')).toBeNull();
    expect(document.querySelectorAll('.search-topbar #search-input')).toHaveLength(0);
    const recent = Array.from(document.querySelectorAll('#srch-side-recent [data-recent]'), (b) => b.textContent);
    expect(recent).toEqual(['nuit polaire', 'phare']);
    expect(document.querySelector('#search-body .srch-recent')).toBeNull();
  });
});
