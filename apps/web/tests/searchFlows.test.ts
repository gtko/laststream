// Page Recherche : résultats en groupes (films, séries, personnalités), filtres, « Charger plus », section studio,
// recherche par description (IA, quota) et réplique citée (« Lire à ce moment »). TMDB et le serveur sont simulés.
import fs from 'node:fs';
import path from 'node:path';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ describeFails: '' as string, played: [] as unknown[] }));

const movie = (id: number, title: string) => ({ id, media_type: 'movie', title, poster_path: '/m' + id + '.jpg', vote_count: 500 - id, popularity: 100 - id / 10, genre_ids: [18], release_date: '2010-01-01' });
const show = (id: number, name: string) => ({ id, media_type: 'tv', name, poster_path: '/t' + id + '.jpg', vote_count: 300, popularity: 50, genre_ids: [18], first_air_date: '2012-01-01' });

vi.mock('../src/data/lt', async (orig) => ({
  ...(await orig<typeof import('../src/data/lt')>()),
  tmdb: vi.fn(async (p: string, params: Record<string, unknown> = {}) => {
    const page = Number(params.page) || 1;
    if (p === 'search/multi') {
      const q = String(params.query);
      if (q === 'rien du tout ici') return { results: [], total_pages: 1 };
      const results = [
        ...Array.from({ length: 16 }, (_, i) => movie(page * 100 + i, 'Lumière ' + (page * 100 + i))),
        show(page * 1000, 'Lumière la série ' + page),
        { id: 9000 + page, media_type: 'person', name: 'Ada Lumière ' + page, known_for: [{ title: 'Le Phare' }, { name: 'Nuit' }], profile_path: null },
      ];
      return { results, total_pages: 6 };
    }
    if (p === 'discover/movie') return { results: Array.from({ length: 20 }, (_, i) => movie(50_000 + page * 100 + i, 'Studio ' + i)), total_pages: 3 };
    return { results: [], total_pages: 1 };
  }),
  postLt: vi.fn(async (route: string) => {
    if (route === 'describe') {
      if (h.describeFails) throw Object.assign(new Error('ia'), { code: h.describeFails });
      return { items: [movie(7001, 'Le Grand Phare'), movie(7002, 'Le Petit Phare')] };
    }
    if (route === 'quote') return { item: movie(7001, 'Le Grand Phare'), imdb: 'tt1', at: 125, line: 'je suis ton père', character: 'Vador' };
    return {};
  }),
}));
vi.mock('../src/ui/avail', () => ({ filterAvailable: async <T,>(x: T) => x }));
vi.mock('../src/ui/registry', async (orig) => ({ ...(await orig<typeof import('../src/ui/registry')>()), supports: async () => true }));
vi.mock('../src/ui/searchStudio', async (orig) => ({
  ...(await orig<typeof import('../src/ui/searchStudio')>()),
  findStudio: async (q: string) => (q === 'pixar' ? { name: 'Pixar', ids: [3] } : null),
}));
vi.mock('../src/data/watchWith', async (orig) => ({ ...(await orig<typeof import('../src/data/watchWith')>()), playAt: (...a: unknown[]) => { h.played.push(a); } }));

let showSearch: () => void;
const detail = () => document.getElementById('detail') as HTMLElement;
const q = <T extends HTMLElement = HTMLElement>(sel: string) => detail().querySelector<T>(sel);

/** Tape la requête puis envoie le formulaire (sans attendre l'anti-rebond). */
function submit(text: string) {
  const inp = q<HTMLInputElement>('#search-input')!;
  inp.value = text;
  q('#search-form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
}

beforeAll(async () => {
  const html = fs.readFileSync(path.resolve(__dirname, '../index.html'), 'utf8');
  document.body.innerHTML = html.slice(html.indexOf('<body>') + 6, html.indexOf('</body>')).replace(/<script[\s\S]*?<\/script>/g, '');
  detail().hidden = false;
  localStorage.setItem('laststream.lastaddon', JSON.stringify({ base: 'http://localhost:7000', config: 'CFG' }));
  vi.stubGlobal('matchMedia', (m: string) => ({ matches: false, media: m, addEventListener() {}, removeEventListener() {} }));
  vi.stubGlobal('IntersectionObserver', class { observe() {} unobserve() {} disconnect() {} });
  window.scrollTo = () => undefined;
  ({ showSearch } = await import('../src/ui/search'));
});

beforeEach(() => { h.describeFails = ''; h.played = []; showSearch(); });

describe('recherche : résultats', () => {
  it('groupes, filtres, « Charger plus » et flèche bas depuis le champ', async () => {
    submit('lumière');
    await vi.waitFor(() => expect(q('#srch-grid-movie')).not.toBeNull());
    expect(q('#srch-people')?.textContent).toContain('Ada Lumière');
    expect(q('#srch-people')?.textContent).toContain('Le Phare');
    const before = q('#srch-grid-movie')!.children.length;
    q('[data-more="movie"]')!.click();
    await vi.waitFor(() => expect(q('#srch-grid-movie')!.children.length).toBeGreaterThan(before));
    q('[data-filter="tv"]')!.click();
    expect(q('[data-filter="tv"]')!.getAttribute('aria-pressed')).toBe('true');
    expect(q('#srch-grid-movie')).toBeNull();
    q('[data-filter="all"]')!.click();
    q<HTMLInputElement>('#search-input')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    expect(q('#srch-grid-movie')).not.toBeNull();
  });

  it('studio : section « Films Pixar » et son « Charger plus »', async () => {
    submit('pixar');
    await vi.waitFor(() => expect(q('#srch-grid-studio')).not.toBeNull());
    expect(q('#srch-h-studio')?.textContent).toBe('Films Pixar');
    const before = q('#srch-grid-studio')!.children.length;
    q('[data-studio-more]')!.click();
    await vi.waitFor(() => expect(q('#srch-grid-studio')!.children.length).toBeGreaterThan(before));
  });

  it('description : titres trouvés par l’IA ; quota atteint : message sans « Réessayer »', async () => {
    submit('un film où un gardien de phare devient fou');
    await vi.waitFor(() => expect(q('#srch-ai')?.textContent).toContain('Le Grand Phare'));
    h.describeFails = 'ai_quota';
    submit('un autre film où un gardien de phare chante');
    await vi.waitFor(() => expect(q('#srch-ai')?.textContent).toContain('en pause pour aujourd’hui'));
    expect(q('[data-ai-retry]')).toBeNull();
  });

  it('réplique citée : retrouvée au bon moment, « Lire à 2:05 » lance la lecture 3 s avant', async () => {
    submit('« je suis ton père »');
    await vi.waitFor(() => expect(q('[data-quote-play]')).not.toBeNull());
    expect(q('#srch-quote')?.textContent).toContain('je suis ton père');
    q('[data-quote-play]')!.click();
    expect(h.played).toHaveLength(1);
    const [, title, start] = h.played[0] as [unknown, { title: string; tmdbId: number }, number];
    expect(title).toMatchObject({ title: 'Le Grand Phare', tmdbId: 7001 });
    expect(start).toBe(122);
  });

  it('un lien vers la recherche précharge son module au premier appui', async () => {
    await import('../src/ui/prefetch');
    const a = document.createElement('a');
    a.href = '#/search';
    document.body.appendChild(a);
    a.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    await new Promise((r) => setTimeout(r, 30));
    a.remove();
    expect(q('#search-input')).not.toBeNull();
  });
});
