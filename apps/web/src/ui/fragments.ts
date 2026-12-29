/* Port du prototype (voir tools/port-prototype.mjs). */
import { ICON } from './icons';
import { friendsButtonHTML } from './socialButton';
import { esc } from './util';
import { motionHooks } from './motionHooks';
import { t } from '../i18n';

/** Titre affiché (nom, clé de la fiche) et détail chargé (logo, bande-annonce). */
type NamedItem = { name: string; key?: string };
type TitleDetail = { logo?: string | null; trailer?: unknown; name?: string | null };

// ---------- Fragments communs (accueil) ----------
export const brandMark = () =>
  '<svg class="logo-mark" viewBox="0 0 120 120" aria-hidden="true"><rect class="lm-bg" width="120" height="120" rx="28"/><polygon class="lm-play" points="42,30 92,60 42,90"/><rect class="lm-bar" x="38" y="44" width="60" height="5"/><rect class="lm-bar" x="38" y="57.5" width="60" height="5"/><rect class="lm-bar" x="38" y="71" width="60" height="5"/></svg>';
const brandWord = () => brandMark() + '<span class="wordmark">last<span class="wm-accent">stream</span></span>';
export const brand = () => '<a href="#/" data-noop class="brand" aria-label="' + t('Laststream, accueil') + '">' + brandWord() + '</a>';
/** Lien Accueil de la barre du haut des pages profondes (LAST-1200) : même logo, navigation ordinaire vers #/ (data-go, go()).
 * Chaque clic ajoute une entrée d'historique, comme tout lien : Retour du navigateur revient à la page quittée, sans boucle
 * (route() remet state.depth à 0 sur l'accueil). */
export const homeLink = () => '<a href="#/" data-go class="brand f-home" aria-label="' + t('Laststream, accueil') + '">' + brandWord() + '</a>';

export function titleEl(it: NamedItem, d: TitleDetail, cls: string) {
  const name = d.name || it.name; // titre du pays du profil (détail), sinon celui de la liste
  if (d.logo) {
    return '<h1 class="' + cls + '"><img class="logo-img" src="' + esc(d.logo) + '" alt="' + esc(name) +
      '" data-logo="' + esc(name) + '"></h1>';
  }
  return '<h1 class="' + cls + '"><span class="title-text">' + esc(name) + '</span></h1>';
}
export const trailerBtn = (it: { key: string }, d: TitleDetail) =>
  d.trailer
    ? '<button type="button" class="btn btn-primary" data-trailer="' + esc(it.key) + '">' + ICON.play + '<span>' + t('Bande-annonce') + '</span></button>'
    : '<button type="button" class="btn btn-primary" disabled title="' + t('Bande-annonce indisponible') + '">' + ICON.play + '<span>' + t('Bande-annonce') + '</span></button>';
export const infoBtn = (it: { key: string }) =>
  '<button type="button" class="btn btn-ghost" data-info="' + esc(it.key) + '">' + ICON.info + '<span>' + t('Plus d’infos') + '</span></button>';

export function heroEmpty() {
  return '<div class="state state-hero" role="status"><p>' + t('La mise en avant n’a pas pu être chargée.') + '</p></div>';
}

export function section<T>(...[id, title, list, render]: [id: string, title: string, list: T[] | null, render: (list: T[]) => string, tag?: string]) {
  const body = list === null
    ? '<p class="row-msg" role="status">' + t('Cette rangée n’a pas pu être chargée.') + '</p>'
    : list.length ? render(list) : '<p class="row-msg">' + t('Aucun contenu pour le moment.') + '</p>';
  return '<section class="row-section" id="' + id + '" aria-labelledby="h-' + id + '">' +
    '<h2 class="row-title" id="h-' + id + '">' + esc(title) + '</h2>' +
    body + '</section>';
}
export const row = (inner: string) => '<div class="row">' + inner + '</div>';
function backBtn() {
  return '<button type="button" class="f-round" data-back data-tip="' + t('Retour') + '" aria-label="' + t('Retour à l’accueil') + '">' + ICON.back + '</button>';
}

/** Barre fixe du haut : barre commune, ou boutons flottants sur les pages plein cadre ; `center` : onglets d'un espace. */
export function topBar(withActions: boolean, center = '') {
  const common = withActions ? '' : motionHooks.pageBar(center);
  if (common) return common;
  const friends = friendsButtonHTML('f-round'); // vide hors compte connecté (profil enfant, mode local)
  const actions = withActions
    ? '<button type="button" class="f-round" data-share data-tip="' + t('Partager') + '" aria-label="' + t('Partager') + '">' + ICON.share + '</button>' +
      '<button type="button" class="f-round" data-fsound hidden aria-pressed="false" data-tip="' + t('Activer le son') + '" aria-label="' + t('Activer le son') + '">' + ICON.mute + '</button>'
    : '';
  return '<div class="f-top' + (center ? ' has-tabs' : '') + '" data-nav><div class="f-top-l">' + backBtn() + homeLink() + '</div>' + center +
    (friends || actions ? '<div class="f-top-r">' + friends + actions + '</div>' : '') + '</div>';
}
export function svcError(msg: string) {
  return topBar(false) + '<article class="fiche f-error" tabindex="-1"><div class="state" role="alert"><p>' + esc(msg) + '</p>' +
    '<div class="f-actions"><button type="button" class="btn btn-ghost" data-back>' + t('Retour') + '</button></div></div></article>';
}
