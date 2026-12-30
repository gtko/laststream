import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MEMORY_CARDS, parseMemory, readMemory, writeMemory, type HomeMemory } from '../src/data/homeMemory';
import { ghostBlock, ghostRegistry, openMemory, settleBlock, settleRegistry, watchGhosts } from '../src/ui/homeGhost';
import { readRow, rememberHome } from '../src/ui/homeRemember';
import { hideTitle, resetFiltersCache } from '../src/data/homeFilters';

const IMG = 'https://image.tmdb.org/t/p/w342/a.jpg';
const mem = (over: Partial<HomeMemory> = {}): HomeMemory => ({
  vw: window.innerWidth,
  rows: { feat: [{ id: 'vedette', t: 'En vedette', y: 300, w: 320, m: 180, c: [{ n: 'Dune', h: '#/movie/438631', i: IMG }] }] },
  off: [],
  ...over,
});
const dom = (html: string): HTMLElement => { const d = document.createElement('div'); d.innerHTML = html; return d; };
const names = (el: Element): string[] => Array.from(el.querySelectorAll('.card-title')).map((n) => (n.textContent ?? '').trim());
const tick = (): Promise<void> => new Promise((r) => { setTimeout(r, 0); });

function page(hb: string, id = 'feat'): HTMLElement {
  document.body.innerHTML = '<div id="app"><main id="main"><div class="rows"><div class="hb" data-hb="' + id + '">' + hb + '</div></div></main></div>';
  return document.querySelector('.hb') as HTMLElement;
}

beforeEach(() => {
  vi.useRealTimers();
  localStorage.clear();
  resetFiltersCache();
  document.body.innerHTML = '';
  openMemory();
});

describe('mémoire', () => {
  it('se relit telle qu’écrite, et jamais dans un autre contexte ou abîmée', () => {
    writeMemory(mem());
    expect(readMemory()).toEqual(mem());
    const raw = localStorage.getItem('laststream.homerows.local');
    expect(parseMemory(raw, 'autre|contexte|').rows).toEqual({});
    expect(parseMemory('{abîmé', '').rows).toEqual({});
    expect(parseMemory(null, '').off).toEqual([]);
  });

  it('écarte les adresses douteuses, les rangées illisibles et les tailles absurdes', () => {
    const c = [{ n: 'A', h: 'javascript:alert(1)', i: 'data:image/png,x' }, 'non', ...Array.from({ length: 30 }, () => ({ n: 'B' }))];
    const m = parseMemory(JSON.stringify({ sig: 's', vw: -4, off: ['up', 3], rows: { up: [{ id: 'u', t: 'U', y: 1e9, c }, null], vide: ['x'] } }), 's');
    expect(m).toMatchObject({ vw: 0, off: ['up'] });
    expect(Object.keys(m.rows)).toEqual(['up']);
    expect(m.rows.up?.[0]?.c[0]).toEqual({ n: 'A' });
    expect(m.rows.up?.[0]?.y).toBeUndefined();
    expect(m.rows.up?.[0]?.c.length).toBeLessThanOrEqual(MEMORY_CARDS);
  });
});

describe('places tenues', () => {
  it('première visite : titre des rangées attendues et cartes vides ; rien pour les rangées propres au compte', () => {
    const el = dom(ghostBlock('up'));
    expect(el.querySelector('.row-title')?.textContent).toBe('Prochainement');
    expect(el.querySelectorAll('.hg-card')).toHaveLength(8);
    expect(ghostBlock('social')).toBe('');
    expect(dom(ghostBlock('u1abc', 'Ma rangée')).textContent).toContain('Ma rangée');
  });

  it('visite suivante : noms, liens et affiches en chargement différé', () => {
    writeMemory(mem());
    openMemory();
    const el = dom(ghostBlock('feat'));
    expect(names(el)).toEqual(['Dune']);
    expect(el.querySelector('a')?.getAttribute('href')).toBe('#/movie/438631');
    expect(el.querySelector('img')?.getAttribute('loading')).toBe('lazy');
    expect(el.querySelector('section')?.getAttribute('style')).toBe('min-height:300px');
    expect(el.querySelector('section')?.getAttribute('aria-hidden')).toBe('true');
  });

  it('autre largeur de fenêtre : les tailles en pixels sont ignorées', () => {
    writeMemory(mem({ vw: window.innerWidth + 200 }));
    openMemory();
    expect(ghostBlock('feat')).not.toContain('style=');
  });

  it('un titre masqué depuis ne revient pas, un nom est échappé, un bloc vide ne réserve rien', () => {
    writeMemory(mem({ rows: { feat: [{ id: 'v', t: 'V', c: [{ n: 'Dune', h: '#/movie/438631' }, { n: '<b>X</b>' }] }] }, off: ['up'] }));
    openMemory();
    hideTitle({ key: 'movie:438631', type: 'movie', id: 438631, title: 'Dune', name: 'Dune' } as never);
    expect(names(dom(ghostBlock('feat')))).toEqual(['<b>X</b>']);
    expect(ghostBlock('up')).toBe('');
  });

  it('registre : titre connu ou retenu ; une rangée sans titre ou restée vide n’a pas de place', () => {
    writeMemory(mem({ rows: { 'reg/because-w-0': [{ id: 'because-w-0', t: 'Parce que tu as regardé Dune', c: [] }] }, off: ['reg/anime'] }));
    openMemory();
    const el = dom(ghostRegistry([{ id: 'because-w-0', title: '' }, { id: 'because-r-0', title: '' }, { id: 'anime', title: 'Anime' }, { id: 'sf', title: 'Science-fiction' }]));
    expect(Array.from(el.querySelectorAll('.row-title')).map((n) => n.textContent)).toEqual(['Parce que tu as regardé Dune', 'Science-fiction']);
  });
});

describe('remplacement', () => {
  it('la vraie rangée prend la place, sans animation ni recharge d’une affiche déjà là', async () => {
    writeMemory(mem());
    openMemory();
    const hb = page('<div id="feat-slot"></div>' + ghostBlock('feat'));
    const old = hb.querySelector('.hg img') as HTMLImageElement;
    Object.defineProperty(old, 'complete', { value: true });
    Object.defineProperty(old, 'naturalWidth', { value: 342 });
    watchGhosts(document);
    (hb.firstElementChild as HTMLElement).innerHTML = '<section class="row-section m-pre" id="vedette"><h2 class="row-title">En vedette</h2><div class="row"><img class="m-img" src="' + IMG + '" loading="lazy"></div></section>';
    await tick();
    expect(hb.querySelector('.hg-box')).toBeNull();
    const sec = hb.querySelector('#vedette') as HTMLElement;
    expect(sec.dataset.mSeen).toBe('1');
    expect(sec.classList.contains('m-pre')).toBe(false);
    expect(sec.querySelector('img')?.classList.contains('m-img')).toBe(false);
  });

  it('plusieurs rangées dans un bloc : une place rendue à chaque arrivée, « Reprendre » n’en prend aucune', async () => {
    writeMemory(mem({ rows: { cont: [{ id: 'reprendre', t: 'Reprendre', c: [] }, { id: '', t: 'Avec tes amis', c: [] }] } }));
    openMemory();
    const hb = page('<div id="cont-slot"></div><div id="social-now"></div>' + ghostBlock('cont', '', 'reprendre'), 'cont');
    expect(hb.querySelectorAll('.hg')).toHaveLength(1);
    watchGhosts(document);
    (hb.querySelector('#cont-slot') as HTMLElement).innerHTML = '<section class="row-section" id="reprendre"></section>';
    await tick();
    expect(hb.querySelectorAll('.hg')).toHaveLength(1);
    (hb.querySelector('#social-now') as HTMLElement).innerHTML = '<section class="row-section" id="amis"></section>';
    await tick();
    expect(hb.querySelectorAll('.hg')).toHaveLength(0);
  });

  it('bloc sans contenu : la place est rendue et n’est plus réservée', () => {
    const hb = page('<div id="up-slot"></div>' + ghostBlock('up'), 'up');
    settleBlock('up');
    expect(hb.querySelector('.hg')).toBeNull();
    expect(ghostBlock('up')).toBe('');
    settleBlock('absent');
  });

  it('registre : remplacée ou rendue selon ce que la rangée contient', () => {
    const slot = dom(ghostRegistry([{ id: 'sf', title: 'SF' }, { id: 'anime', title: 'Anime' }]));
    const el = document.createElement('section');
    settleRegistry(slot, 'sf', el);
    settleRegistry(slot, 'anime', null);
    expect(slot.children).toHaveLength(0);
    expect(el.dataset.mSeen).toBe('1');
    expect(ghostRegistry([{ id: 'sf', title: 'SF' }, { id: 'anime', title: 'Anime' }])).not.toContain('Anime');
  });
});

describe('souvenir de la page', () => {
  const card = '<div class="card tile" data-open="movie:603"><span class="card-media"><img src="' + IMG + '"></span><span class="card-title">Matrix</span></div>';
  const sec = (id: string): string => '<section class="row-section" id="' + id + '"><h2 class="row-title">Titre <a class="row-link">Tout voir</a><button>⋯</button></h2><div class="row">' + card + '</div></section>';

  it('lit le titre sans ses liens, puis nom, fiche et affiche de chaque carte', () => {
    expect(readRow(dom(sec('x')).firstElementChild as HTMLElement)).toEqual({ id: 'x', t: 'Titre', c: [{ n: 'Matrix', h: '#/movie/603', i: IMG }] });
  });

  it('cartes sans titre visible : libellé et lien de la carte ; tailles des formats paysage', () => {
    const el = dom('<section id="y"><div class="row"><a class="ct" href="#/collection/a" aria-label="Netflix"></a></div></section>').firstElementChild as HTMLElement;
    const ct = el.querySelector('.ct') as HTMLElement;
    for (const [k, v] of [['offsetWidth', 320], ['offsetHeight', 180]] as const) Object.defineProperty(ct, k, { value: v });
    expect(readRow(el)).toEqual({ id: 'y', t: '', w: 320, m: 180, c: [{ n: 'Netflix', h: '#/collection/a' }] });
  });

  it('écrit les rangées affichées et garde celles pas encore atteintes ; oublie une liste devenue vide', () => {
    page('<div id="feat-slot">' + sec('vedette') + '</div>');
    document.querySelector('.rows')?.insertAdjacentHTML('beforeend', '<div class="hb" data-hb="reg"><div id="reg-slot">' + sec('sf') + ghostRegistry([{ id: 'anime', title: 'Anime' }]) + '</div></div><div class="hb" data-hb="later"></div>');
    rememberHome(mem({ rows: { 'reg/anime': [{ id: 'anime', t: 'Anime', c: [{ n: 'Akira' }] }], later: [{ id: 'l', t: 'L', c: [] }] }, off: ['feat'] }));
    const m = readMemory();
    expect(Object.keys(m.rows).sort()).toEqual(['feat', 'reg/anime', 'reg/sf']);
    expect(m.off).toEqual([]);
  });

  it('direct et programme TV : la forme est gardée, pas les noms déjà périmés', () => {
    page('<div id="live-slot">' + sec('direct') + '</div>', 'live');
    rememberHome(mem({ rows: {} }));
    expect(readMemory().rows.live?.[0]).toEqual({ id: 'direct', t: 'Titre', c: [{ n: '' }] });
  });

  it('accueil masqué ou en chargement : rien n’est écrit', () => {
    page('<div id="feat-slot">' + sec('vedette') + '</div>');
    const app = document.getElementById('app') as HTMLElement;
    app.hidden = true;
    rememberHome(mem());
    app.hidden = false;
    app.setAttribute('aria-busy', 'true');
    rememberHome(mem());
    expect(localStorage.getItem('laststream.homerows.local')).toBeNull();
  });

  it('se fait seule après l’arrivée des rangées', async () => {
    page('<div id="feat-slot">' + sec('vedette') + '</div>');
    watchGhosts(document);
    await vi.waitFor(() => expect(readMemory().rows.feat?.[0]?.c[0]?.n).toBe('Matrix'), { timeout: 4000 });
  });
});
