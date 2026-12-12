/* Téléphone télécommande, l'affichage : gabarit de la page et rendu de l'état de lecture. Pensé pour une main :
 * tout ce qui sert souvent est dans le bas de l'écran, sous le pouce (pavé tactile, barre Retour / Accueil / Recherche,
 * lecture-pause), le reste (titre, état de la connexion) en haut. Rien ne défile : la page tient dans l'écran.
 * Deux onglets : « Naviguer » (le pavé) et « Lecture » (commandes du lecteur), qui s'ouvre seul quand l'écran lance un film.
 * Les textes venus de l'écran (titre, pistes) sont posés en textContent, jamais en HTML. */
import { t } from '../i18n';

export interface Track { id: string; label: string; on: boolean }
export interface PlayerState {
  title: string; sub: string; ready: boolean; paused: boolean; time: number; dur: number; vol: number; muted: boolean;
  audio: Track[]; subs: Track[]; canNext: boolean; canSkip: boolean;
}
export type Tab = 'pad' | 'browse' | 'play' | 'type';

const ICON = {
  up: '<path d="M6 15l6-6 6 6"/>', down: '<path d="M6 9l6 6 6-6"/>', left: '<path d="M15 6l-6 6 6 6"/>', right: '<path d="M9 6l6 6-6 6"/>',
  back: '<path d="M9 14L4 9l5-5"/><path d="M4 9h11a5 5 0 010 10h-3"/>', home: '<path d="M3 11l9-7 9 7"/><path d="M5 10v10h14V10"/>',
  play: '<path d="M7 4l13 8-13 8z" fill="currentColor"/>', pause: '<path d="M6.5 4.5h3.5v15H6.5zM14 4.5h3.5v15H14z" fill="currentColor" stroke="none"/>',
  rew: '<path d="M3 12a9 9 0 109-9 9 9 0 00-6.4 2.6L3 8"/><path d="M3 3v5h5"/>', fwd: '<path d="M21 12a9 9 0 11-9-9 9 9 0 016.4 2.6L21 8"/><path d="M21 3v5h-5"/>',
  next: '<path d="M5 4l10 8-10 8z" fill="currentColor"/><path d="M18 4v16"/>', stop: '<rect x="6" y="6" width="12" height="12" rx="1.5" fill="currentColor"/>',
  vol: '<path d="M4 9h4l5-4v14l-5-4H4z"/><path d="M16 9a4 4 0 010 6"/>', mute: '<path d="M4 9h4l5-4v14l-5-4H4z"/><path d="M17 9l4 6M21 9l-4 6"/>',
  minus: '<path d="M5 12h14"/>', plus: '<path d="M12 5v14M5 12h14"/>', close: '<path d="M6 6l12 12M18 6L6 18"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="M20 20l-4-4"/>', pad: '<rect x="4" y="4" width="16" height="16" rx="4"/><circle cx="12" cy="12" r="3"/>',
  grid: '<rect x="4" y="4" width="7" height="9" rx="1.5"/><rect x="13" y="4" width="7" height="9" rx="1.5"/><rect x="4" y="15" width="7" height="5" rx="1.5"/><rect x="13" y="15" width="7" height="5" rx="1.5"/>',
  type: '<path d="M4 7V5h16v2M9 19h6M12 5v14"/>', check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
  paste: '<rect x="6" y="4" width="12" height="17" rx="2"/><path d="M9 4V3h6v1"/>',
  tracks: '<rect x="3" y="5" width="18" height="14" rx="3"/><path d="M7 13h4M13 13h4M7 16h7"/>', skip: '<path d="M4 6l7 6-7 6zM12 6l7 6-7 6z" fill="currentColor"/>',
};
type IconName = keyof typeof ICON;
const svg = (name: IconName): string =>
  '<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + ICON[name] + '</svg>';

const seekBtn = (cmd: 'rew' | 'fwd', label: string): string =>
  '<button type="button" class="rp-btn rp-seekbtn" data-cmd="' + cmd + '" aria-label="' + label + '">' + svg(cmd) + '<b aria-hidden="true">10</b></button>';
const dockBtn = (attr: string, icon: IconName, label: string): string =>
  '<button type="button" class="rp-dock-b" ' + attr + '>' + svg(icon) + '<span>' + label + '</span></button>';
const padKey = (dir: 'up' | 'down' | 'left' | 'right', label: string): string =>
  '<button type="button" class="rp-pad-k rp-pad-' + dir + '" data-pad-key="' + dir + '" aria-label="' + label + '">' + svg(dir) + '</button>';

function nowCardHTML(): string {
  return '<section class="rp-mini" data-mini hidden aria-label="' + t('Lecture en cours') + '">' +
    '<button type="button" class="rp-mini-open" data-tab-go="play"><span class="rp-mini-t" data-now-title></span><span class="rp-mini-s" data-now-sub></span>' +
    '<span class="rp-mini-bar" aria-hidden="true"><i data-mini-bar></i></span></button>' +
    '<button type="button" class="rp-mini-pp" data-cmd="toggle" data-toggle aria-label="' + t('Pause') + '">' + svg('pause') + '</button></section>';
}

function padHTML(): string {
  return '<section class="rp-panel rp-panel-pad" data-panel="pad" aria-label="' + t('Navigation') + '">' +
    '<p class="rp-hint">' + t('Glisse pour te déplacer, touche le centre pour valider') + '</p>' +
    '<div class="rp-pad" data-pad role="group" aria-label="' + t('Pavé de navigation') + '">' +
    padKey('up', t('Haut')) + padKey('left', t('Gauche')) + padKey('right', t('Droite')) + padKey('down', t('Bas')) +
    '<button type="button" class="rp-pad-ok" data-pad-key="ok">' + t('OK') + '</button></div></section>';
}

function browseHTML(): string {
  return '<section class="rp-panel rp-panel-browse" data-panel="browse" hidden aria-label="' + t('Parcourir') + '">' +
    '<form class="rp-search" data-find role="search"><span aria-hidden="true">' + svg('search') + '</span>' +
    '<input type="search" enterkeyhint="search" autocomplete="off" maxlength="200" placeholder="' + t('Film, série…') + '" aria-label="' + t('Rechercher un titre') + '" data-fq>' +
    '<button type="button" class="rp-x" data-fq-clear hidden aria-label="' + t('Effacer') + '">' + svg('close') + '</button></form>' +
    '<div class="rp-browse" data-browse><p class="rp-empty" data-bstatus></p><div data-blist></div></div></section>';
}

/** Onglet « Saisie » : la TV demande un texte (champ focalisé), le clavier du téléphone l'écrit en direct. */
function typeHTML(): string {
  return '<section class="rp-panel rp-panel-type" data-panel="type" hidden aria-label="' + t('Saisie') + '">' +
    '<p class="rp-type-eyebrow">' + t('La TV te demande') + '</p><p class="rp-type-label" id="rp-type-l" data-type-label></p>' +
    '<form class="rp-type-form" data-type-form novalidate><input class="rp-type-in" data-type-in autocomplete="off" autocapitalize="off" spellcheck="false" maxlength="2000" enterkeyhint="done" aria-labelledby="rp-type-l" aria-describedby="rp-type-h">' +
    '<div class="rp-type-row"><button type="button" class="rp-cta2" data-type-paste hidden>' + svg('paste') + t('Coller') + '</button>' +
    '<button type="submit" class="rp-cta">' + svg('check') + t('Valider') + '</button></div></form>' +
    '<p class="rp-hint" id="rp-type-h">' + t('Chaque lettre s’affiche en direct sur la TV. « Valider » fait comme OK sur l’écran.') + '</p></section>';
}

function playHTML(): string {
  return '<section class="rp-panel rp-panel-play" data-panel="play" hidden aria-label="' + t('Lecture') + '">' +
    '<div class="rp-play-head"><p class="rp-now-t" data-now-title></p><p class="rp-now-s" data-now-sub></p></div>' +
    '<div class="rp-seek"><input class="rp-range" type="range" min="0" max="1" step="1" value="0" data-seek aria-label="' + t('Position') + '">' +
    '<div class="rp-times"><span data-time>0:00</span><span data-left>-0:00</span></div></div>' +
    '<div class="rp-chips"><button type="button" class="rp-chip rp-chip-hi" data-cmd="skip" data-skip hidden>' + svg('skip') + t('Passer') + '</button>' +
    '<button type="button" class="rp-chip" data-cmd="next" data-next hidden>' + svg('next') + t('Épisode suivant') + '</button>' +
    '<button type="button" class="rp-chip" data-sheet-open="tracks" data-tracks-btn>' + svg('tracks') + t('Audio et sous-titres') + '</button></div>' +
    '<div class="rp-transport">' + seekBtn('rew', t('Reculer de 10 secondes')) +
    '<button type="button" class="rp-btn rp-big" data-cmd="toggle" data-toggle aria-label="' + t('Pause') + '">' + svg('pause') + '</button>' +
    seekBtn('fwd', t('Avancer de 10 secondes')) + '</div>' +
    '<div class="rp-volrow"><button type="button" class="rp-btn rp-sm" data-cmd="stop" aria-label="' + t('Arrêter') + '">' + svg('stop') + '</button>' +
    '<div class="rp-vol" role="group" aria-label="' + t('Volume') + '">' +
    '<button type="button" class="rp-vol-b" data-vol-step="-1" aria-label="' + t('Baisser le volume') + '">' + svg('minus') + '</button>' +
    '<button type="button" class="rp-vol-m" data-mute aria-label="' + t('Couper le son') + '">' + svg('vol') + '<span class="rp-vol-bar" aria-hidden="true"><i data-vol-bar></i></span></button>' +
    '<button type="button" class="rp-vol-b" data-vol-step="1" aria-label="' + t('Monter le volume') + '">' + svg('plus') + '</button></div></div></section>';
}

function sheetsHTML(): string {
  return '<div class="rp-scrim" data-scrim hidden></div>' +
    '<section class="rp-sheet rp-sheet-title" data-sheet="title" hidden role="dialog" aria-labelledby="rp-t-name">' +
    '<div class="rp-hero" data-hero><img alt="" data-hero-img hidden><div class="rp-hero-video" data-hero-video></div>' +
    '<button type="button" class="rp-hero-play" data-trailer hidden>' + svg('play') + '<span>' + t('Bande-annonce') + '</span></button>' +
    '<button type="button" class="rp-x rp-hero-x" data-sheet-close aria-label="' + t('Fermer') + '">' + svg('close') + '</button></div>' +
    '<div class="rp-t-body"><h2 id="rp-t-name" data-t-name></h2><p class="rp-t-meta" data-t-meta></p>' +
    '<div class="rp-t-actions"><button type="button" class="rp-cta" data-open="play">' + svg('play') + t('Lire sur l’écran') + '</button>' +
    '<button type="button" class="rp-cta2" data-open="fiche">' + t('Ouvrir la fiche sur l’écran') + '</button></div>' +
    '<p class="rp-t-ov" data-t-ov></p></div></section>' +
    '<section class="rp-sheet" data-sheet="tracks" hidden role="dialog" aria-label="' + t('Audio et sous-titres') + '">' +
    '<div class="rp-sheet-head"><h2>' + t('Audio et sous-titres') + '</h2><button type="button" class="rp-x" data-sheet-close aria-label="' + t('Fermer') + '">' + svg('close') + '</button></div>' +
    '<div class="rp-lists"><div><h3>' + t('Audio') + '</h3><div class="rp-list" data-list="audio" role="radiogroup" aria-label="' + t('Audio') + '"></div></div>' +
    '<div><h3>' + t('Sous-titres') + '</h3><div class="rp-list" data-list="subs" role="radiogroup" aria-label="' + t('Sous-titres') + '"></div></div></div></section>';
}

export function pageHTML(): string {
  return '<main class="rp" aria-labelledby="rp-title">' +
    '<header class="rp-head"><h1 id="rp-title">' + t('Télécommande') + '</h1><span class="rp-pill" data-status></span></header>' +
    '<p class="rp-msg" data-msg hidden></p>' +
    '<div class="rp-live" data-live hidden>' + nowCardHTML() + '<div class="rp-stage">' + padHTML() + browseHTML() + playHTML() + typeHTML() + '</div>' +
    '<nav class="rp-dock" aria-label="' + t('Actions') + '">' + dockBtn('data-cmd="back"', 'back', t('Retour')) + dockBtn('data-cmd="home"', 'home', t('Accueil')) +
    dockBtn('data-tab="pad" aria-pressed="true"', 'pad', t('Pavé')) + dockBtn('data-tab="browse" aria-pressed="false"', 'grid', t('Parcourir')) +
    dockBtn('data-tab="play" aria-pressed="false" hidden', 'play', t('Lecture')) + dockBtn('data-tab="type" aria-pressed="false" hidden', 'type', t('Saisie')) + '</nav></div>' + sheetsHTML() + '</main>';
}

export const fmt = (s: number): string => {
  const v = Math.max(0, Math.floor(s));
  const h = Math.floor(v / 3600);
  const m = Math.floor((v % 3600) / 60);
  const sec = String(v % 60).padStart(2, '0');
  return h ? h + ':' + String(m).padStart(2, '0') + ':' + sec : m + ':' + sec;
};

/** Volume après un appui sur − ou + : crans de 10 %, bornés. */
export const stepVolume = (vol: number, dir: number): number => Math.round(Math.min(1, Math.max(0, vol + dir * 0.1)) * 10) / 10;

const all = (root: ParentNode, sel: string): HTMLElement[] => [...root.querySelectorAll<HTMLElement>(sel)];

/** Liste de pistes en boutons radio (gros, faciles au pouce) ; `none` ajoute « Aucun » en tête. */
export function fillList(box: HTMLElement, kind: 'audio' | 'subs', tracks: Track[], none: string | null): void {
  const items: Track[] = none === null ? tracks : [{ id: '', label: none, on: !tracks.some((x) => x.on) }, ...tracks];
  const sig = JSON.stringify(items);
  if (box.dataset.sig === sig) return;
  box.dataset.sig = sig;
  box.replaceChildren(...items.map((tr) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'rp-opt';
    b.setAttribute('role', 'radio');
    b.setAttribute('aria-checked', String(tr.on));
    b.dataset.track = kind;
    b.dataset.id = tr.id;
    b.textContent = tr.label;
    return b;
  }));
}

/** Rendu de l'état de lecture (titre, boutons, pistes, volume) ; la position est tenue à jour par renderTime. */
export function renderPlayer(root: ParentNode, p: PlayerState): void {
  for (const el of all(root, '[data-now-title]')) el.textContent = p.title;
  for (const el of all(root, '[data-now-sub]')) el.textContent = p.sub;
  for (const el of all(root, '[data-toggle]')) {
    // eslint-disable-next-line laststream/no-html-sink -- icône fixe
    el.innerHTML = svg(p.paused ? 'play' : 'pause');
    el.setAttribute('aria-label', p.paused ? t('Lecture') : t('Pause'));
  }
  (root.querySelector('[data-skip]') as HTMLElement).hidden = !p.canSkip;
  (root.querySelector('[data-next]') as HTMLElement).hidden = !p.canNext;
  (root.querySelector('[data-tracks-btn]') as HTMLElement).hidden = p.audio.length < 2 && p.subs.length === 0;
  const seek = root.querySelector('[data-seek]') as HTMLInputElement;
  seek.max = String(Math.max(1, p.dur));
  seek.disabled = !p.dur;
  const mute = root.querySelector('[data-mute]') as HTMLElement;
  // eslint-disable-next-line laststream/no-html-sink -- icône fixe et jauge vide
  mute.innerHTML = svg(p.muted ? 'mute' : 'vol') + '<span class="rp-vol-bar" aria-hidden="true"><i data-vol-bar></i></span>';
  mute.setAttribute('aria-pressed', String(p.muted));
  (root.querySelector('[data-vol-bar]') as HTMLElement).style.width = Math.round((p.muted ? 0 : p.vol) * 100) + '%';
  fillList(root.querySelector('[data-list="audio"]') as HTMLElement, 'audio', p.audio, null);
  fillList(root.querySelector('[data-list="subs"]') as HTMLElement, 'subs', p.subs, t('Aucun'));
}

/** Position affichée (curseur, temps écoulé et restant, barre de la carte « en cours »). */
export function renderTime(root: ParentNode, at: number, dur: number, dragging: boolean): void {
  const seek = root.querySelector('[data-seek]') as HTMLInputElement;
  if (!dragging) seek.value = String(Math.round(at));
  const shown = dragging ? Number(seek.value) : at;
  (root.querySelector('[data-time]') as HTMLElement).textContent = fmt(shown);
  (root.querySelector('[data-left]') as HTMLElement).textContent = '-' + fmt(Math.max(0, dur - shown));
  (root.querySelector('[data-mini-bar]') as HTMLElement).style.width = (dur ? Math.min(100, (shown / dur) * 100) : 0).toFixed(1) + '%';
  seek.style.setProperty('--rp-fill', (dur ? Math.min(100, (shown / dur) * 100) : 0).toFixed(1) + '%');
}

/**
 * Onglet affiché : le pavé, Parcourir, les commandes du lecteur (seulement si l'écran lit quelque chose), ou la saisie
 * (seulement si la TV demande un texte).
 */
export function showTab(root: ParentNode, tab: Tab, playing: boolean, typing = false): Tab {
  const cur: Tab = (tab === 'play' && !playing) || (tab === 'type' && !typing) ? 'pad' : tab;
  (root.querySelector('[data-tab="type"]') as HTMLElement).hidden = !typing;
  for (const name of ['pad', 'browse', 'play', 'type'] as const) {
    (root.querySelector('[data-panel="' + name + '"]') as HTMLElement).hidden = cur !== name;
    const b = root.querySelector('[data-tab="' + name + '"]') as HTMLElement;
    b.setAttribute('aria-pressed', String(cur === name));
  }
  (root.querySelector('[data-tab="play"]') as HTMLElement).hidden = !playing;
  (root.querySelector('[data-mini]') as HTMLElement).hidden = !playing || cur === 'play';
  return cur;
}

/** Ouvre une feuille du bas (recherche, pistes) ou les ferme toutes (null). */
export function showSheet(root: ParentNode, name: string | null): void {
  for (const s of all(root, '[data-sheet]')) s.hidden = s.dataset.sheet !== name;
  (root.querySelector('[data-scrim]') as HTMLElement).hidden = name === null;
}
