// « Ce soir ? » (#/choisir) : durée déduite de l'heure, carte du titre proposé, « Un autre », Lire, carte de l'accueil
// et page complète (humeur venue de l'accueil). Aucun réseau : tmdb() et la pile sont simulés.
import fs from 'node:fs';
import path from 'node:path';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const tmdb = vi.hoisted(() => vi.fn());
const postLt = vi.hoisted(() => vi.fn(async () => { throw new Error('hors ligne'); }));
vi.mock('../src/data/lt', () => ({ tmdb, postLt }));

import { autoLength, type PickTitle } from '../src/data/pick';
import { cardHTML, fetchDetail, liveDeps, metaLine, Tonight, tonightFilters, tonightNote, type TonightDeps } from '../src/ui/pickTonight';
import { pickCardHTML, pickLead } from '../src/ui/pickCard';

const at = (h: number, m = 0) => new Date(2026, 11, 9, h, m);
const title = (id: number, over: Partial<PickTitle> = {}): PickTitle => ({
  key: 'movie:' + id, type: 'movie', id, name: 'Film ' + id, posterPath: '/p' + id + '.jpg', backdropPath: '/b' + id + '.jpg', year: '2019',
  overview: 'Résumé ' + id, genreIds: [35], vote: 7.64, ...over,
});
const flush = () => new Promise((r) => setTimeout(r, 0));

beforeAll(() => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
  document.body.innerHTML = /<body>([\s\S]*)<\/body>/.exec(html)![1]!.replace(/<script[\s\S]*?<\/script>/g, '') + '<div id="host"></div>';
});
beforeEach(() => { tmdb.mockReset(); });

describe('autoLength : durée selon l’heure', () => {
  it('film le soir : court s’il reste moins de 1 h 50 avant minuit, moins de 2 h s’il reste moins de 2 h 20', () => {
    expect(autoLength('movie', at(22, 15))).toBe('court');
    expect(autoLength('movie', at(21, 50))).toBe('moyen');
    expect(autoLength('movie', at(20, 0))).toBe('');
    expect(autoLength('movie', at(1, 30))).toBe('court');
    expect(autoLength('movie', at(14, 0))).toBe('');
    expect(autoLength('tv', at(23, 0))).toBe('');
  });

  it('une durée choisie l’emporte ; la phrase n’apparaît que si l’heure décide', () => {
    expect(tonightFilters({ media: 'movie', mood: 'leger' }, at(22, 30))).toEqual({ media: 'movie', mood: 'leger', length: 'court' });
    expect(tonightFilters({ media: 'movie', length: 'long' }, at(22, 30))).toEqual({ media: 'movie', length: 'long' });
    expect(tonightFilters({ media: 'movie' }, at(15, 0))).toEqual({ media: 'movie' });
    expect(tonightNote({ media: 'movie' }, at(21, 50))).toContain('un film de moins de 2 h, pour finir avant minuit');
    expect(tonightNote({ media: 'movie' }, at(22, 15))).toContain('1 h 30 au plus, pour finir avant minuit');
    // 23 h 31 : plus question de promettre minuit.
    expect(tonightNote({ media: 'movie' }, at(23, 31))).toContain('un film court, pour ne pas finir trop tard');
    expect(tonightNote({ media: 'movie' }, at(23, 31))).not.toContain('minuit');
    expect(tonightNote({ media: 'movie' }, at(1, 0))).toContain('un film court');
    expect(tonightNote({ media: 'movie', length: 'moyen' }, at(22, 30))).toBe('');
    expect(tonightNote({ media: 'tv' }, at(22, 30))).toBe('');
  });
});

describe('carte du titre proposé', () => {
  it('genres, durée, année, note et heure de fin d’un film ; durée d’un épisode pour une série', () => {
    const line = metaLine(title(1), { minutes: 102, genres: ['Comédie'] }, at(21, 40));
    expect(line).toMatch(/^Comédie · 1 h 42 · 2019 · 7[,.]6\/10 · fini vers /);
    expect(metaLine(title(2, { type: 'tv', vote: 0, year: '' }), { minutes: 45, genres: [] }, at(21, 0))).toBe('45 min par épisode');
  });

  it('affiche : image, titre en texte, Lire maintenant / Un autre / Fiche, tirages suivants, textes échappés', () => {
    const host = document.getElementById('host')!;
    host.innerHTML = cardHTML(title(3, { name: '<b>Film</b>' }), { minutes: 0, genres: [] }, at(20), { n: 2, upcoming: [{ it: title(4), at: 3 }, { it: title(5), at: 4 }] });
    expect(host.querySelector('.pk-tn-eyebrow')!.textContent).toBe('Ce soir ? · Proposition n° 2');
    expect(host.querySelector('.pk-tn-actions a.btn')!.getAttribute('href')).toBe('#/movie/3');
    expect(Array.from(host.querySelectorAll<HTMLElement>('[data-tn-go]')).map((b) => b.dataset.tnGo)).toEqual(['3', '4']);
    expect(host.querySelector('[data-tn-go="3"] .pk-tn-alt-t')!.textContent).toBe('Film 4');
    expect(host.querySelector('.pk-tn-title')!.textContent).toBe('<b>Film</b>');
    // Titre en texte simple : pas de lien qui prendrait le focus à la télécommande.
    expect(host.querySelector('.pk-tn-title a')).toBeNull();
    expect(host.querySelector('.pk-tn-media')!.getAttribute('href')).toBe('#/movie/3');
    expect(host.querySelector('img')!.getAttribute('src')).toContain('/b3.jpg');
    expect(host.querySelector('[data-tn-play]')!.textContent).toBe('Lire maintenant');
    expect(host.querySelector('[data-tn-next]')!.textContent).toBe('Un autre');
  });

  it('fiche TMDB : durée et deux genres ; épisode pour une série ; vide en cas d’échec', async () => {
    tmdb.mockResolvedValueOnce({ runtime: 118, genres: [{ name: 'Drame' }, { name: 'Crime' }, { name: 'Thriller' }] });
    expect(await fetchDetail(title(4))).toEqual({ minutes: 118, genres: ['Drame', 'Crime'] });
    expect(tmdb).toHaveBeenLastCalledWith('movie/4');
    tmdb.mockResolvedValueOnce({ episode_run_time: [42] });
    expect(await fetchDetail(title(5, { type: 'tv' }))).toEqual({ minutes: 42, genres: [] });
    tmdb.mockRejectedValueOnce(new Error('réseau'));
    expect(await fetchDetail(title(6))).toEqual({ minutes: 0, genres: [] });
  });
});

describe('Tonight : proposer, Un autre, Lire', () => {
  function setup(deck: PickTitle[] | Error) {
    const host = document.getElementById('host')!;
    host.innerHTML = '';
    const deps: TonightDeps = {
      deck: vi.fn(async () => { if (deck instanceof Error) throw deck; return deck; }),
      detail: vi.fn(async () => ({ minutes: 95, genres: ['Comédie'] })),
      play: vi.fn(),
      now: () => at(22, 30),
    };
    return { host, deps, tn: new Tonight(host, deps) };
  }

  it('vignette d’un tirage suivant : ce titre s’affiche en grand, les suivants se décalent', async () => {
    const { host, tn } = setup([title(1), title(2), title(3), title(4), title(5)]);
    await tn.start({ media: 'movie' });
    expect(Array.from(host.querySelectorAll<HTMLElement>('[data-tn-go]')).map((b) => b.dataset.tnGo)).toEqual(['1', '2', '3']);
    (host.querySelector('[data-tn-go="2"]') as HTMLButtonElement).click();
    await flush();
    expect(host.querySelector('.pk-tn-title')!.textContent).toBe('Film 3');
    expect(Array.from(host.querySelectorAll<HTMLElement>('[data-tn-go]')).map((b) => b.dataset.tnGo)).toEqual(['3', '4', '0']);
  });

  it('premier titre de la pile, avec la durée de l’heure ; « Un autre » passe au suivant puis revient au début', async () => {
    const { host, deps, tn } = setup([title(1), title(2)]);
    await tn.start({ media: 'movie', mood: 'leger' });
    expect(deps.deck).toHaveBeenCalledWith({ media: 'movie', mood: 'leger', length: 'court' });
    expect(host.querySelector('.pk-tn-title')!.textContent).toBe('Film 1');
    (host.querySelector('[data-tn-next]') as HTMLButtonElement).click();
    await flush();
    expect(host.querySelector('.pk-tn-title')!.textContent).toBe('Film 2');
    expect(document.activeElement).toBe(host.querySelector('[data-tn-next]'));
    (host.querySelector('[data-tn-next]') as HTMLButtonElement).click();
    await flush();
    expect(host.querySelector('.pk-tn-title')!.textContent).toBe('Film 1');
    (host.querySelector('[data-tn-play]') as HTMLButtonElement).click();
    expect(deps.play).toHaveBeenCalledWith('movie:1', host.querySelector('[data-tn-play]'));
  });

  it('pile vide ou en erreur : message ; une sélection plus récente l’emporte ; arrêt ignore les réponses', async () => {
    const empty = setup(new Error('tmdb'));
    await empty.tn.start({ media: 'movie' });
    expect(empty.host.querySelector('.row-msg')!.textContent).toContain('Rien trouvé');
    const s = setup([title(7)]);
    const first = s.tn.start({ media: 'movie' });
    s.tn.stop();
    await first;
    expect(s.host.querySelector('.pk-tn-title')).toBeNull();
    s.host.querySelector('.pk-tn')!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(s.deps.play).not.toHaveBeenCalled();
  });

  it('dépendances réelles : pile TMDB, fiche, lecture chargée à la demande', async () => {
    const deps = liveDeps();
    expect(deps.now()).toBeInstanceOf(Date);
    expect(deps.detail).toBe(fetchDetail);
    tmdb.mockResolvedValue({ results: [], total_pages: 1 });
    expect(await deps.deck({ media: 'movie' })).toEqual([]);
    const playTitle = vi.fn();
    vi.doMock('../src/ui/ctxmenu.js', () => ({ playTitle }));
    const b = document.createElement('button');
    deps.play('movie:9', b);
    await vi.waitFor(() => expect(playTitle).toHaveBeenCalledWith('movie:9', b, false));
  });
});

describe('carte « Pas d’idée pour ce soir ? » de l’accueil', () => {
  it('humeurs en un clic vers #/choisir/humeur/{id}, plus d’options ; accroche selon l’heure', () => {
    const host = document.getElementById('host')!;
    host.innerHTML = pickCardHTML(at(21, 40));
    expect(host.querySelector('h2')!.textContent).toBe('Pas d’idée pour ce soir ?');
    const links = Array.from(host.querySelectorAll('a')).map((a) => a.getAttribute('href'));
    expect(links).toEqual(['#/choisir/humeur/leger', '#/choisir/humeur/frissons', '#/choisir/humeur/pleurer', '#/choisir/humeur/adrenaline', '#/choisir/humeur/evasion', '#/choisir']);
    expect(pickLead(at(21, 40))).toContain('un titre fini avant minuit');
    expect(pickLead(at(23, 31))).toContain('un titre court');
    expect(pickLead(at(23, 31))).not.toContain('minuit');
    expect(pickLead(at(10, 0))).toBe('Choisis une humeur, on te propose un titre tout de suite.');
  });
});

describe('page #/choisir', () => {
  it('humeur venue de l’accueil cochée, titre proposé sous les réglages, autres façons de choisir dessous', async () => {
    tmdb.mockImplementation(async (p: string) => (p.startsWith('discover/')
      ? { results: [{ id: 11, title: 'Film 11', poster_path: '/p.jpg', backdrop_path: '/b.jpg', release_date: '2019-01-01', genre_ids: [35], vote_average: 7 }], total_pages: 1 }
      : { runtime: 90, genres: [{ name: 'Comédie' }] }));
    const { showPick, teardownPick } = await import('../src/ui/pick');
    const { sel } = await import('../src/ui/pickSel');
    showPick('', 'frissons');
    expect(sel.mood).toBe('frissons');
    const detail = document.getElementById('detail')!;
    expect(detail.querySelector('[data-pkmood="frissons"]')!.getAttribute('aria-pressed')).toBe('true');
    await vi.waitFor(() => expect(detail.querySelector('#pk-tn .pk-tn-title')!.textContent).toBe('Film 11'));
    expect(detail.querySelector('#pk-modes h2')!.textContent).toBe('Ou choisis autrement');
    (detail.querySelector('[data-pkmood="leger"]') as HTMLButtonElement).click();
    expect(sel.mood).toBe('leger');
    await vi.waitFor(() => expect(detail.querySelector('#pk-tn .pk-tn-title')).not.toBeNull());
    showPick('', 'inconnue');
    expect(sel.mood).toBe('leger');
    teardownPick();
  });
});

describe('adresses de #/choisir', () => {
  it('humeur dans l’adresse (#/choisir/humeur/{id}), sous-vues inchangées', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 404 })));
    window.scrollTo = () => undefined;
    const { parseRoute } = (await import('../src/ui/router.js')) as unknown as { parseRoute: () => unknown };
    location.hash = '#/choisir/humeur/leger';
    expect(parseRoute()).toEqual({ kind: 'pick', view: '', mood: 'leger' });
    location.hash = '#/choisir/duel';
    expect(parseRoute()).toEqual({ kind: 'pick', view: 'duel', mood: '' });
    location.hash = '#/choisir';
    expect(parseRoute()).toEqual({ kind: 'pick', view: '', mood: '' });
    vi.unstubAllGlobals();
  });
});
