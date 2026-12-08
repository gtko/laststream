/* Panneau « Ajouter une rangée » de la page Personnaliser l'accueil : une phrase pour l'IA, puis des onglets
 * Collections (catalogue), Studios (sociétés de production TMDB) et Genres, et l'entrée « Créer ma collection »
 * (ui/homeCreate.ts). La rangée choisie est posée à la place voulue (en haut, après « Reprendre », en bas). */
import { addRow, newRowId, type CustomRow, type HomeLayout, type Place, type RowSource } from '../data/homeLayout';
import { genreChoices } from '../data/homeRowSources';
import { loadCatalog, searchCatalog } from '../data/collections/catalog';
import { tmdb } from '../data/lt';
import { studioIds } from './searchStudio.js';
import { openCreator } from './homeCreate';
import { toast } from './dom.js';
import { esc } from './util.js';
import { t as tr } from '../i18n';

export interface AddDeps {
  layout: () => HomeLayout;
  /** Enregistre la disposition ; vrai si elle a été acceptée. */
  add: (next: HomeLayout, id: string) => Promise<boolean>;
  available: () => string[];
}

type Tab = 'col' | 'studio' | 'genre';

/** Studios proposés d'un clic ; un autre se cherche par son nom. */
export const STUDIOS = ['Disney', 'Pixar', 'Studio Ghibli', 'Marvel Studios', 'DreamWorks Animation', 'A24', 'Lucasfilm', 'Illumination', 'Blumhouse', 'Gaumont', 'Warner Bros.', 'Universal Pictures'];
const COLLECTIONS_SHOWN = 40;
let salt = 0;

const panel = { place: 'after-cont' as Place, tab: 'col' as Tab, genreType: 'movie' as 'movie' | 'tv', query: '' };

/** Pose une rangée neuve à la place choisie. */
export async function addSource(deps: AddDeps, title: string, sub: string, src: RowSource): Promise<void> {
  const row: CustomRow = { id: newRowId(Date.now(), salt++), title: title.slice(0, 80), sub, src };
  const ok = await deps.add(addRow(deps.layout(), row, panel.place, deps.available()), row.id);
  toast(ok ? tr('« {title} » ajoutée à l’accueil', { title: row.title }) : tr('Impossible d’ajouter la rangée.'));
}

const pill = (attr: string, val: string, label: string, on: boolean): string =>
  '<button type="button" class="pill" ' + attr + '="' + esc(val) + '" aria-pressed="' + String(on) + '">' + esc(label) + '</button>';

const addItem = (data: string, title: string, sub: string): string =>
  '<li><button type="button" class="he-add-item" ' + data + '><span class="he-add-t">' + esc(title) + '</span><span class="he-add-s">' + esc(sub) + '</span>' +
  '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg></button></li>';

function shellHTML(): string {
  const places: Array<[Place, string]> = [['top', tr('En haut')], ['after-cont', tr('Après « Reprendre »')], ['bottom', tr('En bas')]];
  const tabs: Array<[Tab, string]> = [['col', tr('Collections')], ['studio', tr('Studios')], ['genre', tr('Genres')]];
  return '<h2 class="he-add-h" id="he-add-h">' + tr('Ajouter une rangée') + '</h2>' +
    '<form class="he-ai" data-he-ai><label for="he-ai-q">' + tr('Décris-la, l’IA la remplit') + '</label>' +
    '<div class="he-ai-row"><input id="he-ai-q" class="he-input" type="text" maxlength="80" autocomplete="off" placeholder="' + tr('Polars nordiques bien sombres') + '">' +
    '<button type="submit" class="btn btn-primary btn-sm">' + tr('Créer') + '</button></div></form>' +
    '<div class="he-place" data-nav role="group" aria-label="' + tr('Place sur l’accueil') + '">' + places.map(([v, l]) => pill('data-he-place', v, l, panel.place === v)).join('') + '</div>' +
    '<div class="pills he-tabs" data-nav role="group" aria-label="' + tr('Catégories') + '">' + tabs.map(([v, l]) => pill('data-he-tab', v, l, panel.tab === v)).join('') + '</div>' +
    '<div class="he-tab-body" id="he-tab-body"></div>' +
    '<button type="button" class="btn btn-ghost he-create" data-he-create>' + tr('Créer ma collection') + '</button>';
}

async function collectionsHTML(): Promise<string> {
  const groups = searchCatalog(await loadCatalog(), { query: panel.query });
  const items = groups.flatMap((g) => g.folders.filter((f) => !f.hidden).map((f) => addItem('data-he-folder="' + esc(f.id) + '" data-title="' + esc(f.title) + '" data-sub="' + esc(g.category.title) + '"', f.title, g.category.title)));
  return searchHTML(tr('Chercher une collection')) + '<ul class="he-add-list">' + (items.slice(0, COLLECTIONS_SHOWN).join('') || '<li class="he-empty">' + tr('Aucune collection trouvée.') + '</li>') + '</ul>';
}

const searchHTML = (label: string): string =>
  '<input class="he-input he-search" type="search" data-he-q aria-label="' + esc(label) + '" placeholder="' + esc(label) + '" value="' + esc(panel.query) + '">';

function studiosHTML(): string {
  return '<form class="he-ai-row" data-he-studio-form>' + searchHTML(tr('Un autre studio')) + '<button type="submit" class="btn btn-ghost btn-sm">' + tr('Ajouter') + '</button></form>' +
    '<ul class="he-add-list">' + STUDIOS.map((s) => addItem('data-he-studio="' + esc(s) + '"', s, tr('Studio · tous ses films'))).join('') + '</ul>';
}

function genresHTML(): string {
  const type = panel.genreType;
  const sub = type === 'movie' ? tr('Films') : tr('Séries');
  return '<div class="pills" data-nav role="group" aria-label="' + tr('Type') + '">' + pill('data-he-gtype', 'movie', tr('Films'), type === 'movie') + pill('data-he-gtype', 'tv', tr('Séries'), type === 'tv') + '</div>' +
    '<ul class="he-add-list">' + genreChoices(type).map((g) => addItem('data-he-genre="' + g.id + '" data-title="' + esc(sub + ' · ' + g.label) + '"', g.label, sub)).join('') + '</ul>';
}

async function paintTab(aside: HTMLElement): Promise<void> {
  const body = aside.querySelector<HTMLElement>('#he-tab-body');
  if (!body) return;
  const tab = panel.tab;
  const html = tab === 'col' ? await collectionsHTML().catch(() => '<p class="he-empty">' + tr('Les collections n’ont pas pu être chargées.') + '</p>') : tab === 'studio' ? studiosHTML() : genresHTML();
  // eslint-disable-next-line laststream/no-html-sink -- gabarit local, textes venus de l’API ou de l’utilisateur échappés par esc()
  if (panel.tab === tab) body.innerHTML = html;
}

/** Studio choisi par son nom : sociétés TMDB correspondantes, puis leurs films par popularité. */
export async function addStudio(deps: AddDeps, name: string): Promise<void> {
  const j = await tmdb('search/company', { query: name }).catch(() => null);
  const ids = (studioIds(j?.results, name) as number[]).slice(0, 20);
  if (!ids.length) { toast(tr('Studio introuvable.')); return; }
  await addSource(deps, name, tr('Studio'), { k: 'disc', t: 'movie', p: { with_companies: ids.join('|'), sort_by: 'popularity.desc', 'vote_count.gte': '30' } });
}

function onClick(e: Event, aside: HTMLElement, deps: AddDeps): void {
  const el = e.target instanceof Element ? e.target.closest<HTMLElement>('button') : null;
  const d = el?.dataset;
  if (!el || !d) return;
  if (d.hePlace) { panel.place = d.hePlace as Place; aside.querySelectorAll('[data-he-place]').forEach((b) => b.setAttribute('aria-pressed', String(b === el))); }
  else if (d.heTab) { panel.tab = d.heTab as Tab; panel.query = ''; aside.querySelectorAll('[data-he-tab]').forEach((b) => b.setAttribute('aria-pressed', String(b === el))); void paintTab(aside); }
  else if (d.heGtype) { panel.genreType = d.heGtype as 'movie' | 'tv'; void paintTab(aside); }
  else if (d.heFolder) void addSource(deps, d.title ?? '', tr('Collection · {name}', { name: d.sub ?? '' }), { k: 'folder', id: d.heFolder });
  else if (d.heStudio) void addStudio(deps, d.heStudio);
  else if (d.heGenre) void addSource(deps, d.title ?? '', tr('Genre'), { k: 'disc', t: panel.genreType, p: { with_genres: d.heGenre, sort_by: 'popularity.desc' } });
  else if (el.hasAttribute('data-he-create')) openCreator(aside, { save: (title, sub, src) => addSource(deps, title, sub, src), close: () => mountAddPanel(aside, deps) });
}

function onSubmit(e: Event, aside: HTMLElement, deps: AddDeps): void {
  const form = e.target instanceof HTMLFormElement ? e.target : null;
  if (!form) return;
  e.preventDefault();
  if (form.hasAttribute('data-he-ai')) {
    const input = form.querySelector<HTMLInputElement>('input');
    const q = (input?.value ?? '').trim();
    if (!q) { input?.focus(); return; }
    if (input) input.value = '';
    void addSource(deps, q.charAt(0).toUpperCase() + q.slice(1), tr('IA · d’après ta phrase'), { k: 'ai', q });
  } else if (form.hasAttribute('data-he-studio-form')) {
    const q = form.querySelector<HTMLInputElement>('[data-he-q]')?.value.trim() ?? '';
    if (q) void addStudio(deps, q);
  }
}

let typing = 0;

/** Monte le panneau dans `aside`. */
export function mountAddPanel(aside: HTMLElement, deps: AddDeps): void {
  // eslint-disable-next-line laststream/no-html-sink -- gabarit local, textes venus de l’API ou de l’utilisateur échappés par esc()
  aside.innerHTML = shellHTML();
  const ac = new AbortController();
  const { signal } = ac;
  (aside as HTMLElement & { _heAbort?: AbortController })._heAbort?.abort();
  (aside as HTMLElement & { _heAbort?: AbortController })._heAbort = ac;
  aside.addEventListener('click', (e) => onClick(e, aside, deps), { signal });
  aside.addEventListener('submit', (e) => onSubmit(e, aside, deps), { signal });
  aside.addEventListener('input', (e) => {
    const q = e.target instanceof HTMLInputElement && e.target.matches('[data-he-q]') ? e.target.value : null;
    if (q === null || panel.tab !== 'col') return;
    panel.query = q;
    clearTimeout(typing);
    typing = window.setTimeout(() => { void paintTab(aside).then(() => { const i = aside.querySelector<HTMLInputElement>('[data-he-q]'); i?.focus(); i?.setSelectionRange(q.length, q.length); }); }, 250);
  }, { signal });
  void paintTab(aside);
}
