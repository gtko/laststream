/* Onglets des espaces « TV » et « Streaming » (barre du haut : TV remplace Direct, Streaming remplace Émissions TV).
 * Un onglet remplace l'adresse au lieu d'en empiler une : le bouton Retour quitte l'espace d'un coup. */
import { channelsOn } from '../data/flags';
import { isKidProfile } from '../data/auth';
import { t as tr } from '../i18n';
import { esc } from './util.js';

/** Espace TV : [identifiant, adresse, libellé]. Le guide (#/tv-live) et les émissions (#/emissions) gardent leurs adresses. */
const tvTabs = () => [
  ['direct', '#/tele', tr('En direct')],
  ['guide', '#/tv-live', tr('Guide TV')],
  ['soir', '#/tele/soir', tr('Ce soir')],
  ['emissions', '#/emissions', tr('Replay et émissions')],
  ['chaines', '#/tele/chaines', tr('Mes chaînes')],
];

/** Espace Streaming (chaînes YouTube et Twitch, flag « youtube-twitch »). */
const streamingTabs = () => [
  ['pour-toi', '#/streaming', tr('Pour toi')],
  ['live', '#/streaming/live', tr('En direct')],
  ['videos', '#/streaming/videos', tr('Vidéos')],
  ['chaines', '#/chaines', tr('Mes chaînes')],
  ['plus-tard', '#/streaming/plus-tard', tr('À regarder plus tard')],
];

/**
 * Barre d'onglets ; `current` : identifiant de l'onglet affiché.
 * @param {string} label
 * @param {string[][]} tabs
 * @param {string} current
 */
function hubTabsHTML(label, tabs, current) {
  return '<nav class="hub-tabs" aria-label="' + esc(label) + '" data-nav>' + tabs.map(([id, href, text]) =>
    '<a href="' + href + '" data-hubtab class="hub-tab' + (id === current ? ' is-current" aria-current="page' : '') + '">' + esc(text) + '</a>').join('') + '</nav>';
}

/** Onglets de l'espace TV : jamais sur un profil enfant (il n'a que le guide jeunesse). */
export const tvTabsHTML = (current) => (isKidProfile() ? '' : hubTabsHTML(tr('Sections TV'), tvTabs(), current));

/** Onglets de l'espace Streaming : seulement si le flag est actif. */
/**
 * `hide` : onglets à taire (En direct quand le serveur n'a pas Twitch).
 * @param {string} current
 * @param {string[]} [hide]
 */
export const streamingTabsHTML = (current, hide = []) => (!channelsOn() || isKidProfile() ? '' : hubTabsHTML(tr('Sections Streaming'), streamingTabs().filter(([id]) => id === current || !hide.includes(id)), current));

document.addEventListener('click', (e) => {
  const a = e.target instanceof Element ? e.target.closest('a[data-hubtab]') : null;
  if (!a || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey || e.button !== 0) return;
  e.preventDefault();
  e.stopPropagation();
  const href = a.getAttribute('href') || '';
  if (href && href !== location.hash) location.replace(href);
}, true);
