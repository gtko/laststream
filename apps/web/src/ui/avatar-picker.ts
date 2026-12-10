/*
 * Sélecteur d'avatars DiceBear et Héros (ancien sélecteur de l'éditeur de profil). Il vit maintenant dans le studio
 * d'avatars, onglet « Illustrés » > « Générés ». Déplacé ici pour que le studio et l'éditeur ne dépendent pas
 * l'un de l'autre (pas d'import circulaire avec auth-ui.js).
 */
import { AVATAR_TABS, HERO_FAMILIES, parseAvatar, parseColAvatar, parseHero, randomSeed, tabTiles, type AvatarTab, type HeroFamily } from '../data/avatars';
import { avatarAttrs } from './avatar-art.js';
import { creditsHTML } from './credits';
import { esc } from './util.js';
import { t as tr } from '../i18n';

export function avatarPickerHTML() {
  return '<section class="pf-picker-avatars" aria-labelledby="pfe-av-title"><h3 class="pf-section-title" id="pfe-av-title">' + tr('Avatar') + '</h3>' +
    '<div class="av-tabs pills" role="tablist" aria-label="' + tr('Familles d’avatars') + '">' + AVATAR_TABS.map((t) =>
      '<button type="button" class="pill" role="tab" data-av-tab="' + t.id + '" aria-pressed="false">' + esc(t.label) + '</button>').join('') + '</div>' +
    '<div class="av-subs pills" role="group" aria-label="' + tr('Types de héros') + '" data-av-subs>' + HERO_FAMILIES.map((f) =>
      '<button type="button" class="pill" data-av-sub="' + f.id + '" aria-pressed="false">' + esc(f.label) + '</button>').join('') + '</div>' +
    '<div class="av-tools"><input class="set-input" type="search" name="avsearch" maxlength="40" placeholder="' + tr('Un prénom pour essayer…') + '" aria-label="' + tr('Chercher un avatar à partir d’un mot') + '" autocomplete="off">' +
    '<button type="button" class="btn btn-ghost btn-sm" data-av-random>' + tr('Au hasard') + '</button>' +
    '<button type="button" class="btn btn-ghost btn-sm" data-av-none>' + tr('Initiale') + '</button></div>' +
    '<div class="av-grid" data-av-grid role="group" aria-label="' + tr('Avatars') + '"></div>' +
    '<button type="button" class="btn btn-ghost btn-sm av-more" data-av-more>' + tr('Voir plus') + '</button>' +
    '<details class="av-credits-more"><summary>' + tr('Crédits des illustrations') + '</summary>' + creditsHTML() + '</details></section>';
}

/**
 * Sélecteur d'avatars du formulaire : onglets par famille, recherche / au hasard, grille paginée (rendu à la demande).
 * `onPick(avatar)` est appelé à chaque choix (vignette ou « Initiale »).
 */
export function avatarPicker(node: HTMLElement, cur: { avatar?: string | null; isKid?: boolean }, onPick: (avatar: string | null) => void = () => {}) {
  const PAGE = 48;
  const parsed = parseAvatar(cur.avatar);
  const hero = parseHero(cur.avatar);
  // Avatar « collection » : pas d'onglet qui le liste (le sélecteur des collections est à venir) ; il est gardé tel quel
  // tant que l'utilisateur ne choisit pas autre chose, pour qu'un enregistrement ne l'efface pas.
  const col = parseColAvatar(cur.avatar);
  const valid = !!(parsed || hero || col);
  const state: { avatar: string | null | undefined; tab: AvatarTab; sub: HeroFamily; word: string; shown: number; touched: boolean } = { avatar: valid ? cur.avatar : null, tab: hero ? 'heroes' : parsed ? parsed.style.family : cur.isKid ? 'enfants' : 'heroes', sub: hero ? hero.family : 'heros', word: '', shown: PAGE, touched: valid };
  const grid = node.querySelector('[data-av-grid]') as HTMLElement;
  const more = node.querySelector('[data-av-more]') as HTMLElement;
  const render = () => {
    const tiles = tabTiles(state.tab, state.word, state.sub);
    grid.innerHTML = tiles.slice(0, state.shown).map((t) => // eslint-disable-line laststream/no-html-sink -- valeurs passées par esc() et avatarAttrs()
      '<button type="button" class="av-tile"' + avatarAttrs(t.value, '#94a3b8') + ' data-av-pick="' + esc(t.value) + '" aria-pressed="' + (state.avatar === t.value) + '" aria-label="' + esc(t.style.label + ', ' + t.seed) + '"></button>').join('');
    more.hidden = state.shown >= tiles.length;
    node.querySelectorAll<HTMLElement>('[data-av-tab]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.avTab === state.tab)));
    node.querySelectorAll<HTMLElement>('[data-av-sub]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.avSub === state.sub)));
    (node.querySelector('[data-av-subs]') as HTMLElement).hidden = state.tab !== 'heroes';
  };
  node.addEventListener('click', (e) => {
    const t = e.target instanceof Element ? e.target : null;
    if (!t) return;
    const tab = t.closest<HTMLElement>('[data-av-tab]');
    if (tab) { state.tab = tab.dataset.avTab as AvatarTab; state.shown = PAGE; state.touched = true; render(); return; }
    const sub = t.closest<HTMLElement>('[data-av-sub]');
    if (sub) { state.sub = sub.dataset.avSub as HeroFamily; state.shown = PAGE; render(); return; }
    const pick = t.closest<HTMLElement>('[data-av-pick]');
    if (pick) { state.avatar = pick.dataset.avPick; render(); onPick(state.avatar as string); return; }
    if (t.closest('[data-av-none]')) { state.avatar = null; render(); onPick(null); return; }
    if (t.closest('[data-av-more]')) { state.shown += PAGE; render(); return; }
    if (t.closest('[data-av-random]')) {
      state.word = randomSeed();
      (node.querySelector('input[name="avsearch"]') as HTMLInputElement).value = state.word;
      state.shown = PAGE;
      render();
    }
  });
  node.addEventListener('keydown', (e) => { if (e.key === 'Enter' && (e.target as HTMLInputElement).name === 'avsearch') e.preventDefault(); });
  node.addEventListener('input', (e) => {
    const input = e.target as HTMLInputElement;
    if (input.name !== 'avsearch') return;
    state.word = input.value;
    state.shown = PAGE;
    render();
  });
  render();
  return {
    value: () => state.avatar,
    kidChanged: (isKid: boolean) => { if (!state.touched) { state.tab = isKid ? 'enfants' : 'heroes'; state.shown = PAGE; render(); } },
  };
}
