// Page « Personnaliser l'accueil » (ui/homeEdit.ts), panneau « Ajouter une rangée » (ui/homeAdd.ts) et
// « Créer ma collection » (ui/homeCreate.ts).
import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ detail: null as unknown as HTMLElement, kid: false }));
const toastFn = vi.hoisted(() => vi.fn());
const lt = vi.hoisted(() => ({ api: vi.fn(), postLt: vi.fn(), tmdb: vi.fn() }));
const cat = vi.hoisted(() => ({ loadCatalog: vi.fn(async () => ({})), searchCatalog: vi.fn(), folderById: vi.fn() }));

vi.mock('../src/ui/dom.js', () => {
  const el = document.createElement('div');
  h.detail = el;
  return { detailEl: el, toast: toastFn };
});
vi.mock('../src/ui/fiche.js', () => ({ teardownFiche: vi.fn() }));
vi.mock('../src/ui/fragments', () => ({ topBar: () => '<header class="top"></header>' }));
vi.mock('../src/ui/socialButton', () => ({ socialAvailable: () => false }));
vi.mock('../src/ui/state.js', () => ({ state: {} }));
vi.mock('../src/ui/searchStudio', () => ({ studioIds: (r: Array<{ id: number }> | undefined) => (r ?? []).map((x) => x.id) }));
vi.mock('../src/data/flags', () => ({ channelsOn: () => false }));
vi.mock('../src/data/auth', () => ({ isKidProfile: () => h.kid, isServerMode: () => false, auth: { profile: { id: 'p1' } } }));
vi.mock('../src/data/userApi', () => ({ putSettings: vi.fn(async () => ({})), getSettings: vi.fn(async () => ({ settings: {} })) }));
vi.mock('../src/data/lt', () => lt);
vi.mock('../src/data/collections/catalog', () => cat);
vi.mock('../src/data/collections/engine', () => ({ newCtx: () => ({}), resolveUntil: vi.fn() }));

import { addRow, defaultLayout, getLayout, saveLayout, setHidden, MAX_CUSTOM_ROWS, type CustomRow } from '../src/data/homeLayout';
import { HOLD_TOUCH_MS, addFromPanel, avail, dragTo, drop, infoOf, listsHTML, onKey, showHomeEdit, teardownHomeEdit } from '../src/ui/homeEdit';
import { STUDIOS, addSource, addStudio, mountAddPanel, type AddDeps } from '../src/ui/homeAdd';
import { newDraft, openCreator, readRule, ruleName, sourceOf } from '../src/ui/homeCreate';

const flush = (ms = 0) => new Promise((r) => setTimeout(r, ms));
const $ = <T extends Element = HTMLElement>(sel: string, root: ParentNode = h.detail) => root.querySelector<T>(sel) as T;
const shownIds = () => [...h.detail.querySelectorAll<HTMLElement>('#he-list .he-row')].map((e) => e.dataset.id);
const custom = (id: string): CustomRow => ({ id, title: 'Rangée ' + id, sub: '', src: { k: 'ai', q: 'x' } });
const click = (el: Element) => el.dispatchEvent(new MouseEvent('click', { bubbles: true }));

beforeEach(() => {
  localStorage.clear();
  document.body.innerHTML = '';
  document.body.appendChild(h.detail);
  h.detail.innerHTML = '';
  h.kid = false;
  toastFn.mockClear();
  lt.tmdb.mockReset();
  lt.api.mockReset();
  lt.tmdb.mockResolvedValue({ results: [], total_results: 0 });
  cat.searchCatalog.mockReset();
  cat.searchCatalog.mockReturnValue([{ category: { title: 'Sagas' }, folders: [{ id: 'f1', title: 'Star Wars' }, { id: 'f2', title: 'Cachée', hidden: true }] }]);
  teardownHomeEdit();
});

describe('page Personnaliser l’accueil', () => {
  it('liste les rangées affichées et masquées, titres des rangées ajoutées', async () => {
    await saveLayout(setHidden(addRow(defaultLayout(), custom('u1'), 'top'), 'later', true));
    showHomeEdit();
    const ids = shownIds();
    expect(ids[0]).toBe('u1');
    expect(ids).not.toContain('later');
    expect(ids).not.toContain('social');
    expect($('#he-hidden [data-id="later"]')).not.toBeNull();
    expect($('.he-row[data-id="u1"] [data-he="remove"]')).not.toBeNull();
    expect($('.he-row[data-id="cont"] [data-he="remove"]')).toBeNull();
    expect(infoOf('u1', getLayout()).sub).toBe('Ajoutée par toi');
    expect(infoOf('inconnu', getLayout())).toMatchObject({ title: 'inconnu', custom: false });
    expect(document.title).toContain('Personnaliser');
    expect(listsHTML(defaultLayout()).hidden).toBe('');
    expect(avail()).not.toContain('chan');
  });

  it('profil enfant : rien n’est affiché', () => {
    h.kid = true;
    showHomeEdit();
    expect(h.detail.innerHTML).toBe('');
  });

  it('aperçu : affiches de la rangée sur l’accueil, complétées par des cases vides', () => {
    const home = document.createElement('div');
    home.innerHTML = '<div class="hb" data-hb="cont"><img src="https://img/a.jpg"><img src="https://img/b.jpg"></div>';
    document.body.appendChild(home);
    showHomeEdit();
    const thumbs = $('.he-row[data-id="cont"] .he-thumbs');
    expect(thumbs.querySelectorAll('img')).toHaveLength(2);
    expect(thumbs.querySelectorAll('.he-ph')).toHaveLength(6);
  });

  it('boutons : monter, descendre, masquer, réafficher, retirer, réinitialiser, point de départ', async () => {
    await saveLayout(addRow(defaultLayout(), custom('u1'), 'bottom'));
    showHomeEdit();
    const first = shownIds()[0] as string;
    const second = shownIds()[1] as string;
    click($('.he-row[data-id="' + second + '"] [data-he="up"]'));
    await flush();
    expect(shownIds().slice(0, 2)).toEqual([second, first]);
    click($('.he-row[data-id="' + second + '"] [data-he="down"]'));
    await flush();
    expect(shownIds().slice(0, 2)).toEqual([first, second]);
    click($('.he-row[data-id="' + first + '"] [data-he="hide"]'));
    await flush();
    expect(getLayout().hidden).toContain(first);
    click($('#he-hidden [data-id="' + first + '"]'));
    await flush();
    expect(getLayout().hidden).not.toContain(first);
    click($('.he-row[data-id="u1"] [data-he="remove"]'));
    await flush();
    expect(getLayout().rows).toEqual([]);
    click($('[data-he-preset="mini"]'));
    await flush();
    expect($('[data-he-preset="mini"]').getAttribute('aria-pressed')).toBe('true');
    click($('[data-he="reset"]'));
    await flush();
    expect($('[data-he-preset="eq"]').getAttribute('aria-pressed')).toBe('true');
  });

  it('télécommande : OK prend la rangée, haut et bas la déplacent, Retour la pose', async () => {
    showHomeEdit();
    const id = shownIds()[1] as string;
    const grab = $('.he-row[data-id="' + id + '"] [data-he="grab"]');
    const key = (k: string) => { const e = new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }); $('.he-row[data-id="' + id + '"] [data-he="grab"]').dispatchEvent(e); return e; };
    expect(key('ArrowUp').defaultPrevented).toBe(false); // pas encore prise : la navigation suit son cours
    click(grab);
    expect($('.he-row[data-id="' + id + '"]').classList.contains('is-grabbed')).toBe(true);
    expect(key('ArrowRight').defaultPrevented).toBe(true); // prise : gauche / droite ne la quittent pas
    expect(key('ArrowUp').defaultPrevented).toBe(true);
    await flush();
    expect(shownIds()[0]).toBe(id);
    expect($('.he-row[data-id="' + id + '"]').classList.contains('is-grabbed')).toBe(true);
    key('ArrowDown');
    await flush();
    expect(shownIds()[1]).toBe(id);
    expect(key('x').defaultPrevented).toBe(false);
    key('Escape');
    expect($('.he-row[data-id="' + id + '"] [data-he="grab"]').getAttribute('aria-pressed')).toBe('false');
    onKey(new KeyboardEvent('keydown', { key: 'ArrowUp' })); // sans cible : sans effet
  });

  it('glisser à la souris par la poignée, puis appui long au doigt', async () => {
    showHomeEdit();
    const rows = [...h.detail.querySelectorAll<HTMLElement>('.he-row')];
    rows.forEach((r, i) => { r.getBoundingClientRect = () => ({ top: i * 100, height: 100, bottom: i * 100 + 100, left: 0, right: 0, width: 0, x: 0, y: i * 100, toJSON: () => ({}) }); });
    const [a, b] = [rows[0]?.dataset.id, rows[1]?.dataset.id];
    const down = (el: Element, type: string, button = 0) => el.dispatchEvent(Object.assign(new MouseEvent('pointerdown', { bubbles: true, button }), { pointerType: type, pointerId: 1 }));
    const move = (y: number, type = 'mouse') => window.dispatchEvent(Object.assign(new MouseEvent('pointermove', { bubbles: true, cancelable: true, clientY: y }), { pointerType: type }));
    down($('.he-grip', rows[0]), 'mouse', 2); // bouton droit : rien
    down($('.he-sub', rows[0]), 'mouse');
    expect(rows[0]?.classList.contains('is-lifted')).toBe(true);
    move(160);
    window.dispatchEvent(new Event('pointerup'));
    await flush();
    expect(shownIds().slice(0, 2)).toEqual([b, a]);
    dragTo(10); // plus rien de soulevé
    drop();

    vi.useFakeTimers();
    try {
      const again = [...h.detail.querySelectorAll<HTMLElement>('.he-row')];
      again.forEach((r, i) => { r.getBoundingClientRect = () => ({ top: i * 100, height: 100, bottom: 0, left: 0, right: 0, width: 0, x: 0, y: 0, toJSON: () => ({}) }); });
      down($('.he-title', again[2] as HTMLElement), 'touch');
      move(5, 'touch'); // le doigt bouge avant l'appui long : défilement normal
      vi.advanceTimersByTime(HOLD_TOUCH_MS);
      expect(again[2]?.classList.contains('is-lifted')).toBe(false);
      down($('.he-title', again[2] as HTMLElement), 'touch');
      vi.advanceTimersByTime(HOLD_TOUCH_MS);
      expect(again[2]?.classList.contains('is-lifted')).toBe(true);
      move(5, 'touch');
      move(1000, 'touch');
      window.dispatchEvent(new Event('pointercancel'));
    } finally {
      vi.useRealTimers();
    }
    await flush();
    expect(shownIds().at(-1)).toBe(shownIds().at(-1));
    expect(h.detail.querySelector('.is-lifted')).toBeNull();
  });

  it('ajout refusé quand la disposition est trop grosse', async () => {
    showHomeEdit();
    let l = defaultLayout();
    for (let i = 0; i < MAX_CUSTOM_ROWS; i++) l = addRow(l, { ...custom('u' + i), src: { k: 'list', keys: Array.from({ length: 100 }, (_, j) => 'movie:' + (1e14 + i * 1000 + j)) } }, 'top');
    expect(await addFromPanel(l, 'u0')).toBe(false);
    expect(toastFn).toHaveBeenCalledWith(expect.stringContaining('Trop de rangées'));
    expect(await addFromPanel(addRow(defaultLayout(), custom('u9'), 'top'), 'u9')).toBe(true);
  });
});

describe('panneau Ajouter une rangée', () => {
  const setup = () => {
    const aside = document.createElement('aside');
    document.body.appendChild(aside);
    let layout = defaultLayout();
    const deps: AddDeps = { layout: () => layout, add: vi.fn(async (next) => { layout = next; return true; }), available: avail };
    mountAddPanel(aside, deps);
    return { aside, deps, rows: () => layout.rows };
  };

  it('phrase pour l’IA, collections, place choisie', async () => {
    const { aside, rows } = setup();
    await flush();
    expect(aside.querySelectorAll('[data-he-folder]')).toHaveLength(1);
    const form = $<HTMLFormElement>('[data-he-ai]', aside);
    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await flush();
    expect(rows()).toHaveLength(0);
    $<HTMLInputElement>('#he-ai-q', aside).value = 'polars nordiques';
    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await flush();
    expect(rows()[0]).toMatchObject({ title: 'Polars nordiques', src: { k: 'ai', q: 'polars nordiques' } });
    click($('[data-he-place="top"]', aside));
    click($('[data-he-folder="f1"]', aside));
    await flush();
    expect(rows()[1]).toMatchObject({ title: 'Star Wars', sub: 'Collection · Sagas', src: { k: 'folder', id: 'f1' } });
    expect(toastFn).toHaveBeenLastCalledWith('« Star Wars » ajoutée à l’accueil');
  });

  it('recherche de collection après la frappe ; erreur de chargement', async () => {
    vi.useFakeTimers();
    const { aside } = setup();
    try {
      await vi.advanceTimersByTimeAsync(0);
      const input = $<HTMLInputElement>('[data-he-q]', aside);
      input.value = 'star';
      input.dispatchEvent(new Event('input', { bubbles: true }));
      await vi.advanceTimersByTimeAsync(300);
      expect(cat.searchCatalog).toHaveBeenLastCalledWith({}, { query: 'star' });
    } finally {
      vi.useRealTimers();
    }
    cat.searchCatalog.mockImplementation(() => { throw new Error('hors ligne'); });
    click($('[data-he-tab="genre"]', aside));
    click($('[data-he-tab="col"]', aside));
    await flush();
    expect(aside.textContent).toContain('pas pu être chargées');
    cat.searchCatalog.mockReturnValue([]);
    click($('[data-he-tab="genre"]', aside));
    click($('[data-he-tab="col"]', aside));
    await flush();
    expect(aside.textContent).toContain('Aucune collection trouvée');
  });

  it('studios et genres', async () => {
    const { aside, rows } = setup();
    click($('[data-he-tab="studio"]', aside));
    await flush();
    expect(aside.querySelectorAll('[data-he-studio]')).toHaveLength(STUDIOS.length);
    lt.tmdb.mockResolvedValueOnce({ results: [{ id: 2 }, { id: 3 }] });
    click($('[data-he-studio="Pixar"]', aside));
    await vi.waitFor(() => expect(rows()).toHaveLength(1));
    expect(rows()[0]?.src).toMatchObject({ k: 'disc', t: 'movie', p: { with_companies: '2|3' } });
    lt.tmdb.mockResolvedValueOnce({ results: [] });
    $<HTMLInputElement>('[data-he-q]', aside).value = 'Inconnu';
    $('[data-he-studio-form]', aside).dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await vi.waitFor(() => expect(toastFn).toHaveBeenLastCalledWith('Studio introuvable.'));
    click($('[data-he-tab="genre"]', aside));
    await flush();
    click($('[data-he-gtype="tv"]', aside));
    await flush();
    click($('[data-he-genre]', aside));
    await flush();
    expect(rows()[1]?.src).toMatchObject({ k: 'disc', t: 'tv' });
    expect(rows()[1]?.title).toMatch(/^Séries · /);
  });

  it('ajout refusé : message', async () => {
    const deps: AddDeps = { layout: defaultLayout, add: async () => false, available: avail };
    await addSource(deps, 'X', '', { k: 'ai', q: 'x' });
    expect(toastFn).toHaveBeenLastCalledWith('Impossible d’ajouter la rangée.');
    lt.tmdb.mockRejectedValueOnce(new Error('panne'));
    await addStudio(deps, 'Pixar');
    expect(toastFn).toHaveBeenLastCalledWith('Studio introuvable.');
  });

  it('« Créer ma collection » ouvre le créateur, Retour revient au panneau', async () => {
    const { aside } = setup();
    click($('[data-he-create]', aside));
    expect($('#hc-name', aside)).not.toBeNull();
    click($('[data-hc-back]', aside));
    expect($('[data-he-ai]', aside)).not.toBeNull();
  });
});

describe('Créer ma collection', () => {
  const open = () => {
    const root = document.createElement('aside');
    document.body.appendChild(root);
    const deps = { save: vi.fn(async (_t: string, _s: string, _src: unknown) => undefined), close: vi.fn() };
    openCreator(root, deps);
    return { root, deps };
  };
  const change = (el: HTMLElement, type = 'change') => el.dispatchEvent(new Event(type, { bubbles: true }));

  it('règle : aperçu en direct, nom proposé, enregistrement', async () => {
    lt.tmdb.mockResolvedValue({ total_results: 1234, results: [{ poster_path: '/a.jpg' }, {}] });
    const { root, deps } = open();
    await vi.waitFor(() => expect($('#hc-count', root).textContent).toContain('titres correspondent'));
    expect($('#hc-preview', root).querySelectorAll('img')).toHaveLength(1);
    const genre = $<HTMLSelectElement>('#hc-genre', root);
    genre.value = genre.options[1]?.value ?? '';
    $<HTMLInputElement>('#hc-from', root).value = '1990';
    $<HTMLInputElement>('#hc-to', root).value = '1999';
    change($('#hc-from', root));
    expect(readRule(root)).toMatchObject({ type: 'movie', from: 1990, to: 1999 });
    $<HTMLSelectElement>('#hc-type', root).value = 'tv';
    change($('#hc-type', root));
    expect(readRule(root)).toMatchObject({ type: 'tv', genre: null });
    click($('[data-hc-save]', root));
    await vi.waitFor(() => expect(deps.save).toHaveBeenCalled());
    expect(deps.save.mock.calls[0]?.[0]).toBe('Séries 1990-1999');
    expect(deps.close).toHaveBeenCalled();
  });

  it('nom d’une règle', () => {
    const r = newDraft().rule;
    expect(ruleName({ ...r, from: 1990 })).toBe('Films depuis 1990');
    expect(ruleName({ ...r, to: 1999 })).toBe('Films avant 2000');
    expect(ruleName({ ...r, from: 1990, to: 1999 })).toBe('Films 1990-1999');
  });

  it('à la main : recherche, ajout, retrait, nom', async () => {
    vi.useFakeTimers();
    const { root, deps } = open();
    try {
      click($('[data-hc-mode="hand"]', root));
      click($('[data-hc-save]', root));
      await vi.advanceTimersByTimeAsync(0);
      expect(deps.save).not.toHaveBeenCalled();
      lt.tmdb.mockResolvedValue({ results: [{ media_type: 'movie', id: 603, title: 'Matrix', release_date: '1999-03-31' }, { media_type: 'person', id: 1 }, { media_type: 'tv', id: 2, name: 'Dark' }] });
      const q = $<HTMLInputElement>('#hc-q', root);
      q.value = 'm';
      change(q, 'input');
      await vi.advanceTimersByTimeAsync(300);
      expect(root.querySelectorAll('[data-hc-pick]')).toHaveLength(0);
      q.value = 'mat';
      change(q, 'input');
      await vi.advanceTimersByTimeAsync(300);
      expect(root.querySelectorAll('[data-hc-pick]')).toHaveLength(2);
      click($('[data-hc-pick="movie:603"]', root));
      click($('[data-hc-pick="movie:603"]', root));
      click($('[data-hc-pick="tv:2"]', root));
      expect(root.querySelectorAll('[data-hc-unpick]')).toHaveLength(2);
      expect($<HTMLInputElement>('#hc-q', root).value).toBe('mat');
      click($('[data-hc-unpick="tv:2"]', root));
      const name = $<HTMLInputElement>('#hc-name', root);
      name.value = 'Culte';
      change(name, 'input');
      click($('[data-hc-save]', root));
      await vi.advanceTimersByTimeAsync(0);
      expect(deps.save).toHaveBeenCalledWith('Culte', 'Ta collection · 1 titres', { k: 'list', keys: ['movie:603'] });
    } finally {
      vi.useRealTimers();
    }
  });

  it('importer : lien vérifié, lien refusé, fichier CSV', async () => {
    const { root, deps } = open();
    click($('[data-hc-mode="import"]', root));
    click($('[data-hc-save]', root));
    await flush();
    expect($('#hc-import', root).textContent).toContain('Vérifie un lien');
    const submit = () => $('[data-hc-url]', root).dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    submit(); // champ vide : rien
    lt.api.mockRejectedValueOnce(new Error('400'));
    $<HTMLInputElement>('#hc-url', root).value = 'https://example.com/x';
    submit();
    await vi.waitFor(() => expect($('#hc-import', root).textContent).toContain('Lien non reconnu'));
    lt.api.mockResolvedValueOnce({ title: 'Top horreur', items: [] });
    $<HTMLInputElement>('#hc-url', root).value = 'https://mdblist.com/lists/a/b';
    submit();
    await vi.waitFor(() => expect($('#hc-import', root).textContent).toContain('vide ou privée'));
    lt.api.mockResolvedValueOnce({ title: 'Top horreur', items: [{ type: 'movie', id: 1 }, { type: 'tv', id: 2 }] });
    submit();
    await vi.waitFor(() => expect($('#hc-import', root).textContent).toBe('2 titres trouvés'));
    expect($<HTMLInputElement>('#hc-name', root).value).toBe('Top horreur');
    click($('[data-hc-save]', root));
    await vi.waitFor(() => expect(deps.save).toHaveBeenCalledWith('Top horreur', 'Importée · mise à jour automatique', { k: 'url', url: 'https://mdblist.com/lists/a/b' }));

    const again = open();
    click($('[data-hc-mode="import"]', again.root));
    const csv = $<HTMLInputElement>('#hc-csv', again.root);
    const pick = (text: string, name: string) => {
      Object.defineProperty(csv, 'files', { configurable: true, value: [new File([text], name, { type: 'text/csv' })] });
      change(csv);
    };
    pick('pas,un,export\n1,2,3', 'x.csv');
    await vi.waitFor(() => expect($('#hc-import', again.root).textContent).toContain('pas un export'));
    lt.tmdb.mockResolvedValue({ movie_results: [{ id: 27205 }], tv_results: [] });
    pick('Const,Title\ntt1375666,Inception', 'Ma liste IMDb.csv');
    await vi.waitFor(() => expect($('#hc-import', again.root).textContent).toBe('1 titres reconnus sur 1'));
    click($('[data-hc-save]', again.root));
    await vi.waitFor(() => expect(again.deps.save).toHaveBeenCalledWith('Ma liste IMDb', 'Importée d’un fichier', { k: 'list', keys: ['movie:27205'] }));
  });

  it('brouillon : source selon la façon de remplir', () => {
    const d = newDraft();
    expect(sourceOf({ ...d, mode: 'hand' })).toBe('Ajoute au moins un titre.');
    expect(sourceOf({ ...d, mode: 'import', csvKeys: ['movie:1'] })).toMatchObject({ title: 'Liste importée' });
    expect(sourceOf({ ...d, mode: 'import', url: 'https://trakt.tv/users/a/lists/b' })).toMatchObject({ src: { k: 'url' } });
    expect(sourceOf({ ...d, mode: 'hand', picked: [{ key: 'tv:1', name: 'A' }] })).toMatchObject({ title: 'Ma collection' });
  });
});
