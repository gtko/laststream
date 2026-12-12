/* Page Ensemble (#/ensemble[/<onglet>]) : tout ce qui se regarde à plusieurs. Remplace l'ancienne page Watch parties (#/parties redirige ici).
 * Coque : en-tête (titre, sous-titre, Amis, « Rejoindre avec un code », « Créer un salon »), onglets Maintenant / Ce soir / À venir / Salons publics / Passées.
 * « Maintenant » (concept A, ensembleHome.ts) : rangées « Tes amis » et « Salons et soirées », activité et billets en bandeau ;
 * « Salons publics » : la liste complète (parties.ts). Colonne latérale des autres onglets (ensembleSide.ts) : amis disponibles, activité, billets. « Ce soir », « À venir » et « Passées » (eveningsPane.js) : soirées planifiées.
 * Compte connecté hors profil enfant seulement (le routeur renvoie un profil enfant à l'accueil). */
import { canAdmin, isKidProfile, isServerMode } from '../data/auth';
import { parseJoinHash } from '../party/join';
import { detailEl } from './dom.js';
import { mountEnsembleHome } from './ensembleHome';
import { mountEnsembleSide } from './ensembleSide';
import { ENSEMBLE_TABS, ensembleHash, ensembleTabOf } from './ensembleTabs';
import { openEveningForm } from './eveningForm';
import { EVENING_TABS, mountEveningsPane } from './eveningsPane';
import { teardownFiche } from './fiche.js';
import { brand } from './fragments';
import { tabbar } from './home.js';
import { ICON } from './icons';
import { mountPartiesPane, openCreateParty } from './parties';
import { ensFriendsBadgeHTML, socialAvailable } from './socialButton';
import { state } from './state.js';
import { mainNavHTML, topActionsHTML } from './topnav';
import { esc } from './util';
import { t as tr } from '../i18n';

const root = detailEl as HTMLElement;

/** Suffixe des ids des menus de cette barre : la barre de l'accueil (masquée) garde les siens. */
const BAR_ID = '-ens';

const SUBTITLE = tr('Tout ce qui se regarde à plusieurs : salons ouverts, soirées planifiées, amis disponibles.');

/**
 * Adresse du salon désigné par la saisie de « Rejoindre avec un code » : lien d'invitation complet (avec ou sans jeton d'invité),
 * `#/party/<id>` ou identifiant seul. Chaîne vide si la saisie n'est pas reconnue.
 * Limite : le serveur n'a pas (encore) de code court distinct de l'identifiant du salon ; seuls l'identifiant et les liens sont acceptés.
 */
export function roomHashOfCode(raw: unknown) {
  const v = String(raw || '').trim();
  if (!v) return '';
  const at = v.indexOf('#/');
  const frag = at >= 0 ? v.slice(at) : '';
  if (frag) return parseJoinHash(frag) || /^#\/party\/[A-Za-z0-9_-]{1,64}$/.test(frag) ? frag : '';
  return /^[A-Za-z0-9_-]{1,64}$/.test(v) ? '#/party/' + v : '';
}

const barHTML = (social: boolean) =>
  '<header class="topbar">' + brand() + '<nav class="nav" aria-label="' + tr('Principale') + '">' + mainNavHTML({ current: 'ensemble', idSuffix: BAR_ID, social }) + '</nav>' +
  topActionsHTML({ social, server: isServerMode(), owner: canAdmin(), idSuffix: BAR_ID }) + '</header>';

const tabsHTML = (tab: string) =>
  '<nav class="ens-tabs" aria-label="' + tr('Sections d’Ensemble') + '">' +
  ENSEMBLE_TABS.map(([id, label]) =>
    '<a class="ens-tab' + (id === tab ? ' is-on' : '') + '" href="' + ensembleHash(id) + '" data-go' + (id === tab ? ' aria-current="page"' : '') + '>' + esc(label) + '</a>').join('') + '</nav>';


const JOIN_MSG_ID = 'ens-join-msg';

const headHTML = () =>
  '<header class="ens-head"><div class="ens-head-t"><h1 class="ens-title" id="ens-title" tabindex="-1">' + tr('Ensemble') + '</h1><p class="ens-sub">' + SUBTITLE + '</p></div>' +
  '<div class="ens-acts"><a class="btn btn-ghost" href="#/friends" data-go>' + ICON.users + tr('Amis') + ensFriendsBadgeHTML() + '</a>' +
  '<button type="button" class="btn btn-ghost" data-ens-join aria-expanded="false" aria-controls="ens-join">' + tr('Rejoindre avec un code') + '</button>' +
  '<button type="button" class="btn btn-ghost" data-ens-plan>' + ICON.calendar + tr('Planifier une soirée') + '</button>' +
  '<button type="button" class="btn btn-primary" data-ens-create>' + ICON.plus + tr('Créer un salon') + '</button></div></header>' + joinFormHTML();

/** Formulaire « Rejoindre avec un code » (replié tant que le bouton n'est pas pressé). */
const joinFormHTML = () =>
  '<form class="ens-join" id="ens-join" data-ens-join-form hidden novalidate>' +
  '<label class="sr-only" for="ens-join-input">' + tr('Code ou lien d’invitation du salon') + '</label>' +
  '<input id="ens-join-input" class="ens-join-input" type="text" name="code" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="' + tr('Code ou lien d’invitation du salon') + '">' +
  '<button type="submit" class="btn btn-primary">' + tr('Rejoindre') + '</button>' +
  '<p class="ens-join-msg" id="' + JOIN_MSG_ID + '" data-ens-join-msg role="status"></p></form>';

const HERO_SUB = tr('Chacun lit avec sa source, vos lectures restent calées. Lance une soirée en deux clics.');

/** En-tête de la vue « Maintenant » (concept A) : grand titre, phrase, trois actions ; le formulaire de code reste le même. */
const heroHTML = () =>
  '<header class="ens-head ens-hero"><div class="ens-head-t"><h1 class="ens-title" id="ens-title" tabindex="-1">' + tr('Ensemble') + '</h1><p class="ens-sub">' + HERO_SUB + '</p></div>' +
  '<div class="ens-acts"><button type="button" class="btn btn-primary" data-ens-create>' + ICON.plus + tr('Créer un salon') + '</button>' +
  '<button type="button" class="btn btn-ghost" data-ens-plan>' + ICON.calendar + tr('Planifier une soirée') + '</button>' +
  '<button type="button" class="btn btn-ghost" data-ens-join aria-expanded="false" aria-controls="ens-join">' + tr('Rejoindre avec un code') + '</button></div></header>' +
  joinFormHTML();

/** Vue « Maintenant » : rangées (ensembleHome, activité comprise) puis rappel des billets. */
const homeHTML = (label: string) =>
  '<section class="ensh" id="ens-home" aria-label="' + esc(label) + '"></section><aside class="ens-side ens-strip" id="ens-side" aria-label="' + tr('Billets') + '"></aside>';

/** Page d'un compte connecté : vue « Maintenant » en rangées (concept A), autres onglets en panneau + colonne latérale. */
function mountSocialPage(current: string) {
  const label = (ENSEMBLE_TABS.find(([id]) => id === current) as readonly [string, string])[1];
  const home = current === 'maintenant';
  const body = home ? homeHTML(label) : '<div class="ens-grid"><section class="ens-panel" id="ens-panel" aria-label="' + esc(label) + '">' +
    '</section><aside class="ens-side" id="ens-side" aria-label="' + tr('Amis, activité et billets') + '"></aside></div>';
  // eslint-disable-next-line laststream/no-html-sink -- contenu dynamique échappé par esc (nom du profil, libellés)
  root.innerHTML = '<div class="s-a ens-root' + (home ? ' ens-home' : '') + '">' + barHTML(true) + '<article class="svc-page ens-page" aria-labelledby="ens-title">' +
    (home ? heroHTML() : headHTML()) + tabsHTML(current) + body + '</article>' + tabbar('ensemble') + '</div>';
  const homeEl = root.querySelector('#ens-home');
  if (homeEl) mountEnsembleHome(homeEl);
  const panel = root.querySelector('#ens-panel');
  if (current === 'salons-publics' && panel) mountPartiesPane(panel);
  else if (EVENING_TABS.includes(current) && panel) mountEveningsPane(panel, current);
  const side = root.querySelector('#ens-side');
  if (side) mountEnsembleSide(side, !home, !home);
}

/** Affiche la page `tab` (identifiant d'onglet ; défaut : Maintenant). */
export function showEnsemble(tab = 'maintenant') {
  teardownFiche();
  state.kind = 'ensemble';
  const current = ensembleTabOf(tab) || 'maintenant';
  document.title = tr('Ensemble · Laststream');
  if (!socialAvailable()) {
    // eslint-disable-next-line laststream/no-html-sink -- contenu dynamique échappé par esc (nom du profil, libellés)
    root.innerHTML = '<div class="s-a ens-root">' + barHTML(false) + '<article class="svc-page ens-page" aria-labelledby="ens-title">' +
      '<header class="ens-head"><div class="ens-head-t"><h1 class="ens-title" id="ens-title" tabindex="-1">' + tr('Ensemble') + '</h1></div></header>' +
      '<p class="row-msg" role="status">' + (isKidProfile() ? tr('Les salons ne sont pas disponibles sur un profil enfant.') : tr('Connecte-toi à un compte Laststream pour regarder à plusieurs.')) + '</p></article>' + tabbar() + '</div>';
  } else mountSocialPage(current);
  const h1 = root.querySelector<HTMLElement>('#ens-title');
  if (h1) h1.focus({ preventScroll: true });
}

root.addEventListener('click', (e) => {
  if (state.kind !== 'ensemble') return;
  const t = e.target instanceof Element ? e.target : null;
  if (!t) return;
  if (t.closest('[data-ens-create]')) { e.preventDefault(); openCreateParty(); return; }
  const plan = t.closest('[data-ens-plan]');
  if (plan) { e.preventDefault(); openEveningForm({ opener: plan }); return; }
  const join = t.closest('[data-ens-join]');
  if (join) {
    e.preventDefault();
    const form = root.querySelector('[data-ens-join-form]');
    if (!(form instanceof HTMLElement)) return;
    const open = form.hidden;
    form.hidden = !open;
    join.setAttribute('aria-expanded', String(open));
    const input = form.querySelector('input');
    if (open && input) input.focus({ preventScroll: true });
  }
});

/** Marque (ou démarque) le champ de code : invalide, et décrit par le message d'erreur (JOIN_MSG_ID). */
function markJoinInvalid(input: HTMLInputElement, invalid: boolean) {
  if (invalid) {
    input.setAttribute('aria-invalid', 'true');
    input.setAttribute('aria-describedby', JOIN_MSG_ID);
  } else {
    input.removeAttribute('aria-invalid');
    input.removeAttribute('aria-describedby');
  }
}

root.addEventListener('submit', (e) => {
  const form = e.target instanceof Element ? e.target.closest('[data-ens-join-form]') : null;
  if (!form || state.kind !== 'ensemble') return;
  e.preventDefault();
  const input = form.querySelector('input');
  const msg = form.querySelector('[data-ens-join-msg]');
  const hash = roomHashOfCode(input ? input.value : '');
  if (hash) {
    if (msg) msg.textContent = '';
    if (input) markJoinInvalid(input, false);
    location.hash = hash;
  } else {
    if (msg) msg.textContent = tr('Code non reconnu : colle le lien d’invitation ou l’identifiant du salon.');
    if (input) {
      markJoinInvalid(input, true);
      input.focus({ preventScroll: true });
    }
  }
});

/** Saisie corrigée : la marque d'erreur et le message tombent. */
root.addEventListener('input', (e) => {
  const input = e.target instanceof HTMLInputElement && e.target.closest('[data-ens-join-form]') ? e.target : null;
  if (!input || state.kind !== 'ensemble' || !input.hasAttribute('aria-invalid') || !roomHashOfCode(input.value)) return;
  markJoinInvalid(input, false);
  const msg = (input.closest('[data-ens-join-form]') as Element).querySelector('[data-ens-join-msg]');
  if (msg) msg.textContent = '';
});
