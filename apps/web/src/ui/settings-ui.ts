/* Composants de la page Réglages : catégories, lignes, interrupteurs, puces, cartes de groupe.
 * Pur HTML (chaînes) : aucun état, aucun effet de bord. Les comportements sont dans settings.js et homeprefs.js. */
import { esc } from './util';
import { t } from '../i18n';

const svg = (d: string) => '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + d + '</svg>';

export const SET_ICON = {
  user: svg('<circle cx="12" cy="8" r="3.6"/><path d="M4.5 20c.8-3.8 3.7-6 7.5-6s6.7 2.2 7.5 6"/>'),
  palette: svg('<path d="M12 3a9 9 0 1 0 0 18c1.4 0 2-.9 2-1.8 0-1.2-1-1.5-1-2.7 0-1 .8-1.7 1.8-1.7H17a4 4 0 0 0 4-4C21 6.6 17 3 12 3z"/><circle cx="7.8" cy="11" r="1"/><circle cx="10.5" cy="7.4" r="1"/><circle cx="15" cy="7.8" r="1"/>'),
  globe: svg('<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c2.6 2.6 3.9 5.6 3.9 9s-1.3 6.4-3.9 9c-2.6-2.6-3.9-5.6-3.9-9S9.400 5.600 12 3z"/>'),
  play: svg('<rect x="3" y="5" width="18" height="14" rx="3"/><path d="M10.200 9.300v5.400l4.500-2.700z"/>'),
  home: svg('<path d="M4 11l8-7 8 7v8.500a1 1 0 0 1-1 1h-4.500V15h-5v5.500H5a1 1 0 0 1-1-1z"/>'),
  server: svg('<rect x="3.500" y="4" width="17" height="6.500" rx="2"/><rect x="3.500" y="13.500" width="17" height="6.500" rx="2"/><path d="M7.500 7.300h.01M7.500 16.800h.01"/>'),
  layers: svg('<path d="M12 3l9 5-9 5-9-5z"/><path d="M3 12.500l9 5 9-5M3 16.500l9 5 9-5"/>'),
  eye: svg('<path d="M2.500 12S6 5.500 12 5.500 21.500 12 21.500 12 18 18.500 12 18.500 2.500 12 2.500 12z"/><circle cx="12" cy="12" r="2.800"/>'),
  eyeOff: svg('<path d="M4 4l16 16"/><path d="M9.800 5.800A9 9 0 0 1 12 5.500c6 0 9.500 6.500 9.500 6.500a15 15 0 0 1-3 3.700M6.300 7.700C3.800 9.500 2.500 12 2.500 12S6 18.500 12 18.500c1.300 0 2.500-.3 3.500-.8"/>'),
  film: svg('<rect x="4" y="4" width="16" height="16" rx="2.500"/><path d="M4 9h16M4 15h16M9 4v16M15 4v16"/>'),
  x: svg('<path d="M6.500 6.500l11 11M17.500 6.500l-11 11"/>'),
  subtitles: svg('<rect x="3" y="5" width="18" height="14" rx="3"/><path d="M7 11h4M13 11h4M7 15h2.500M11.500 15h5.500"/>'),
  shield: svg('<path d="M12 3l7.500 3v5.500c0 4.500-3 7.800-7.500 9.500-4.500-1.700-7.500-5-7.500-9.500V6z"/><path d="M9 12l2.200 2.200L15.500 10"/>'),
  grid: svg('<rect x="4" y="4" width="7" height="7" rx="1.500"/><rect x="13" y="4" width="7" height="7" rx="1.500"/><rect x="4" y="13" width="7" height="7" rx="1.500"/><rect x="13" y="13" width="7" height="7" rx="1.500"/>'),
  users: svg('<circle cx="9" cy="8.500" r="3.200"/><path d="M3 19.500c.7-3.300 3-5 6-5s5.300 1.700 6 5"/><circle cx="17" cy="9.500" r="2.400"/><path d="M17 14.500c2.200.2 3.600 1.600 4.200 4"/>'),
  tree: svg('<circle cx="12" cy="5" r="2"/><circle cx="6" cy="19" r="2"/><circle cx="18" cy="19" r="2"/><path d="M12 7v5M12 12H6v5M12 12h6v5"/>'),
  chart: svg('<path d="M4 20V4M4 20h16"/><path d="M8 15l3.500-4 3 2.500L19 8"/>'),
  database: svg('<ellipse cx="12" cy="6" rx="7.500" ry="3"/><path d="M4.500 6v6c0 1.700 3.400 3 7.500 3s7.500-1.300 7.500-3V6M4.500 12v6c0 1.700 3.400 3 7.500 3s7.500-1.300 7.500-3v-6"/>'),
  tv: svg('<rect x="3" y="5" width="18" height="12" rx="2.500"/><path d="M8 21h8M12 17v4"/>'),
  party: svg('<circle cx="8" cy="9" r="3"/><circle cx="16.500" cy="9.500" r="2.500"/><path d="M2.500 19c.6-3 2.700-4.500 5.500-4.500s4.900 1.500 5.500 4.500M14.500 15c2.600-.3 4.700.9 5.500 4"/>'),
  flag: svg('<path d="M5 21V4M5 4h11l-2 4 2 4H5"/>'),
  sliders: svg('<path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2"/><circle cx="9" cy="17" r="2"/>'),
  scroll: svg('<path d="M7 4h11v13a3 3 0 0 1-3 3H6a3 3 0 0 0 3-3V6a2 2 0 0 0-2-2z"/><path d="M10 9h5M10 13h5"/>'),
  back: svg('<path d="M15 5l-7 7 7 7"/>'),
};

/** Catégorie des Réglages : `label` sert au menu et au titre du panneau, `sub` résume la catégorie sous son nom dans le menu du téléphone. */
export interface SetCategory { id: string; label: string; sub: string }

/** Catégories du menu (ordre d'affichage). Un seul panneau est affiché à la fois. */
export const CATEGORIES: SetCategory[] = [
  { id: 'playback', label: t('Lecture'), sub: t('Intro, épisode suivant, qualité') },
  { id: 'audio', label: t('Langues'), sub: t('Audio, sous-titres, pays') },
  { id: 'appearance', label: t('Apparence'), sub: t('Ambiance et couleur') },
  { id: 'home', label: t('Accueil'), sub: t('Ce qui est proposé ou non') },
  { id: 'family', label: t('Famille'), sub: t('Code parental, scènes sensibles') },
  { id: 'sources', label: t('Sources'), sub: t('Médiathèque, extensions, TV') },
  { id: 'device', label: t('Cet appareil'), sub: t('Lecteur, téléchargements, télécommande') },
  { id: 'account', label: t('Compte'), sub: t('Profil, foyer, données') },
];

const FIND_ICON = svg('<circle cx="11" cy="11" r="7"/><path d="M20 20l-4-4"/>');

/**
 * Menu des catégories : champ de recherche puis liste de mots. `badges` : { [idCatégorie]: texte } — pastille d'attention
 * (point ambre) sur les données réelles seulement. `subs` remplace le résumé d'une catégorie par ses valeurs du moment.
 */
export function navHTML(cats: SetCategory[], active: string | null | undefined, badges?: Record<string, string> | null, subs?: Record<string, string> | null): string {
  const bd: Record<string, string> = badges || {};
  const sb: Record<string, string> = subs || {};
  const list = cats.map((c) => {
    const on = c.id === active;
    const warn = bd[c.id];
    return '<li data-nav><button type="button" class="set-nav-i" data-set-cat="' + c.id + '" tabindex="' + (on ? '0' : '-1') + '" aria-current="' + (on ? 'true' : 'false') + '"><span class="set-nav-t">' + esc(c.label) + '</span>' +
      '<span class="set-nav-s' + (warn ? ' is-warn' : '') + '">' + esc(warn || sb[c.id] || c.sub) + '</span>' + (warn ? '<span class="set-nav-dot" aria-hidden="true"></span>' : '') + '</button></li>';
  }).join('');
  return '<nav class="set-nav" aria-label="' + t('Catégories de réglages') + '">' +
    '<label class="set-find">' + FIND_ICON + '<input type="search" class="set-find-i" data-set-find autocomplete="off" placeholder="' + t('Chercher un réglage') + '" aria-label="' + t('Chercher un réglage') + '"></label>' +
    '<div class="set-find-r" data-set-results role="group" aria-label="' + t('Réglages trouvés') + '" hidden></div>' +
    '<ul class="set-nav-list">' + list + '</ul></nav>';
}

/** Panneau d'une catégorie : bouton de retour au menu (téléphone), titre, puis le contenu. Masqué tant qu'il n'est pas actif. */
export function panelHTML(cat: SetCategory, active: boolean, inner: string): string {
  return '<section class="set-panel" id="set-p-' + cat.id + '" data-cat="' + cat.id + '" aria-labelledby="set-h-' + cat.id + '" tabindex="-1"' + (active ? '' : ' hidden') + '>' +
    '<header class="set-panel-h"><button type="button" class="set-back" data-set-menu>' + SET_ICON.back + '<span>' + t('Réglages') + '</span></button>' +
    '<h2 id="set-h-' + cat.id + '">' + esc(cat.label) + '</h2></header>' + inner + '</section>';
}

/** Groupe de réglages : petit titre, description facultative, action facultative à droite du titre, puis les lignes (sans cadre). */
export function card(title: string | null | undefined, body: string, opts?: { attrs?: string; desc?: string; aside?: string } | null): string {
  const o = opts || {};
  return '<div class="set-card"' + (o.attrs ? ' ' + o.attrs : '') + '>' +
    (title ? '<div class="set-card-h"><div class="set-card-t"><h3>' + esc(title) + '</h3>' + (o.desc ? '<p>' + esc(o.desc) + '</p>' : '') + '</div>' + (o.aside || '') + '</div>' : '') +
    '<div class="set-card-b">' + body + '</div></div>';
}

let uid = 0;
const nextId = () => 'set-r' + (++uid);

/** Interrupteur : bouton role=switch (la valeur est dans aria-checked). `attrs` : name, data-set-pref… */
function switchHTML(on: unknown, attrs: string | null | undefined, labelledBy: string) {
  return '<button type="button" class="set-switch" role="switch" data-set-toggle aria-checked="' + (on ? 'true' : 'false') + '"' +
    (labelledBy ? ' aria-labelledby="' + labelledBy + '"' : '') + (attrs ? ' ' + attrs : '') + '><span class="set-switch-k"></span></button>';
}

/** Ligne de réglage : libellé et description à gauche, contrôle à droite. `stack` : contrôle pleine largeur sous le libellé. */
export function rowHTML(label: string, desc: string | null | undefined, control: (id: string) => string, opts?: { stack?: boolean } | null): string {
  const o = opts || {};
  const id = nextId();
  return '<div class="set-row' + (o.stack ? ' is-stack' : '') + '" data-nav><div class="set-row-t"><span class="set-row-l" id="' + id + '">' + esc(label) + '</span>' +
    (desc ? '<span class="set-row-d" id="' + id + '-d">' + esc(desc) + '</span>' : '') + '</div><div class="set-row-c">' + control(id) + '</div></div>';
}

/** Ligne avec interrupteur (toute la ligne est cliquable). */
export function switchRow(label: string, desc: string | null | undefined, on: unknown, attrs?: string | null): string {
  const id = nextId();
  return '<div class="set-row" data-nav data-sw-row><div class="set-row-t"><span class="set-row-l" id="' + id + '">' + esc(label) + '</span>' +
    (desc ? '<span class="set-row-d">' + esc(desc) + '</span>' : '') + '</div><div class="set-row-c">' + switchHTML(on, attrs, id) + '</div></div>';
}

/** Ligne avec un champ (texte, nombre, mot de passe, liste déroulante). `inner` reçoit l'identifiant du champ. */
export function fieldRow(label: string, desc: string | null | undefined, inner: (id: string) => string, opts?: { stack?: boolean } | null): string {
  const o = opts || {};
  const id = nextId();
  return '<div class="set-row' + (o.stack ? ' is-stack' : '') + '" data-nav><label class="set-row-t" for="' + id + '"><span class="set-row-l">' + esc(label) + '</span>' +
    (desc ? '<span class="set-row-d">' + esc(desc) + '</span>' : '') + '</label><div class="set-row-c">' + inner(id) + '</div></div>';
}

/**
 * Ligne à choix segmenté (2 ou 3 valeurs courtes) : boutons radio côte à côte. `pref` nomme le réglage (data-set-seg),
 * `value` la valeur choisie ; une valeur absente des choix ne coche rien (réglage fin fait ailleurs).
 */
export function segRow(label: string, desc: string | null | undefined, seg: { pref: string; choices: ReadonlyArray<readonly [string, string]>; value: string }): string {
  const { pref, choices, value } = seg;
  const id = nextId();
  return '<div class="set-row" data-nav><div class="set-row-t"><span class="set-row-l" id="' + id + '">' + esc(label) + '</span>' +
    '<span class="set-row-d" data-seg-desc="' + pref + '">' + esc(desc || '') + '</span></div><div class="set-row-c"><div class="set-seg" role="radiogroup" aria-labelledby="' + id + '" data-set-seg="' + pref + '">' +
    choices.map(([v, l]) => '<button type="button" role="radio" data-val="' + esc(v) + '" aria-checked="' + (v === value ? 'true' : 'false') + '">' + esc(l) + '</button>').join('') +
    '</div></div></div>';
}

/** Coche le choix `value` d'un segment (aucun si la valeur n'en fait pas partie). */
export function setSeg(group: Element, value: string): void {
  group.querySelectorAll('[data-val]').forEach((b) => b.setAttribute('aria-checked', String(b.getAttribute('data-val') === value)));
}

/** « Plus de réglages » : les réglages fins d'une catégorie, repliés par défaut. Vide si `inner` est vide. */
export function moreHTML(inner: string): string {
  if (!inner) return '';
  const n = (inner.match(/class="set-row[ "]/g) || []).length;
  return '<div class="set-more"><div class="set-more-h" data-nav><button type="button" class="set-more-b" data-set-more aria-expanded="false">' + esc(t('Plus de réglages')) +
    (n ? ' <span class="set-more-n">' + n + '</span>' : '') + '</button></div><div class="set-more-c" hidden>' + inner + '</div></div>';
}

/** Puce à cocher (bouton role=checkbox) : langues, résolutions, genres. */
export function chipHTML(label: string, on: unknown, attrs?: string | null): string {
  return '<button type="button" class="set-chip" role="checkbox" aria-checked="' + (on ? 'true' : 'false') + '"' + (attrs ? ' ' + attrs : '') + '>' +
    '<span class="set-chip-i" aria-hidden="true"></span><span class="set-chip-l">' + esc(label) + '</span></button>';
}

export const chipsHTML = (label: string, chips: string): string => '<div class="set-chips" role="group" aria-label="' + esc(label) + '" data-nav>' + chips + '</div>';

/** Lit l'état d'un interrupteur ou d'une puce (bouton à aria-checked) ou d'une case native. */
export function isOn(el: Element | null | undefined): boolean {
  if (!el) return false;
  if (el instanceof HTMLInputElement && el.type === 'checkbox') return el.checked;
  return el.getAttribute('aria-checked') === 'true';
}

/** Inverse un interrupteur ou une puce, et renvoie le nouvel état. */
export function flip(el: Element): boolean {
  const on = !isOn(el);
  el.setAttribute('aria-checked', String(on));
  return on;
}
