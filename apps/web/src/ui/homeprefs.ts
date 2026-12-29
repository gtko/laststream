/* « Ne plus proposer » (fiche, menu contextuel) et réglages de l'accueil par profil : titres masqués (une ligne, « Gérer »
 * ouvre #/hidden) et genres bannis. Le profil enfant n'a ni le bouton ni le panneau : son accueil est déjà filtré par l'âge et les rubriques. */
import {
  GENRE_OPTIONS, bannedGenreIds, currentFilters, hideTitle, isHiddenKey, setGenreBanned, unhideTitle, type GenreKey,
} from '../data/homeFilters';
import { isKidProfile } from '../data/auth';
import { recoSignal } from '../data/recoApi';
import { toast } from './dom';
import { card, chipHTML, chipsHTML, switchRow } from './settings-ui';
import { getOwnedOnly } from '../mediaServers/owned';
import { sourceMode } from '../mediaServers/presence';
import { t as tr, tn } from '../i18n';
import '../styles/homeprefs.css';

/** Retire un titre de l'accueil, avec annulation dans le message. */
function hideFromHome(key: string, title?: string, poster?: string) {
  if (isKidProfile()) return;
  if (!hideTitle({ key, title: title || key, poster: poster || '' })) {
    toast(tr('Liste pleine : réaffiche des titres dans les réglages'));
    return;
  }
  recoSignal('hide', key);
  toast(tr('Plus jamais proposé'), { ms: 5000, action: { label: tr('Annuler'), run: () => { unhideTitle(key); toast(tr('Proposé à nouveau')); } } });
}

/** Bascule « Ne plus proposer » / « Réafficher » (menu contextuel). */
export function toggleHidden(key: string, title?: string, poster?: string) {
  if (isKidProfile()) return;
  if (isHiddenKey(key)) {
    unhideTitle(key);
    toast(tr('Proposé à nouveau'));
  } else {
    hideFromHome(key, title, poster);
  }
}

/** Clé d'un genre depuis l'attribut `data-ban-genre` : identifiant TMDB (nombre) ou clé d'une catégorie dérivée (« anime »). */
const genreKeyOf = (s: string) => (/^\d+$/.test(s) ? Number(s) : s) as GenreKey;

/** Titres masqués : une seule ligne compacte avec « Gérer » (vue dédiée #/hidden), ou l'état vide sans bouton. */
function hiddenLineHTML(n: number) {
  if (!n) return '<div class="hm-line is-empty" data-home-hidden><p class="hm-line-t">' + tr('Aucun titre masqué') + '</p></div>';
  return '<div class="hm-line" data-home-hidden><p class="hm-line-t">' + tr('Titres masqués —') + ' <span data-hidden-count>' + tn(n, '{n} titre', '{n} titres') + '</span></p>' +
    '<button type="button" class="btn btn-ghost btn-sm" data-hidden-nav aria-label="' + tr('Gérer les titres masqués') + '">' + tr('Gérer') + '</button></div>';
}

const genreCount = () => { const b = bannedGenreIds(); return GENRE_OPTIONS.filter((g) => g.ids.some((id) => b.has(id))).length; };
const genreCountText = (n: number) => (n ? tn(n, '{n} genre exclu', '{n} genres exclus') : tr('Aucun genre exclu'));

/** Contenu du panneau « Accueil et recommandations » (sans l'en-tête de panneau). Vide pour un profil enfant. */
export function homePanelHTML() {
  if (isKidProfile()) return '';
  const f = currentFilters();
  const banned = bannedGenreIds();
  const n = genreCount();
  const chips = chipsHTML(tr('Genres à ne jamais proposer'), GENRE_OPTIONS.map((g) =>
    chipHTML(g.label, g.ids.some((id) => banned.has(id)), 'data-ban-genre="' + g.ids.join(',') + '"')).join(''));
  const info = card('', '<p class="hm-info">' + tr('Les films vus ou regardés à 90 % et les séries vues en entier ne sont plus proposés sur l’accueil. Ils restent dans la bibliothèque, la recherche et la fiche.') + '</p>');
  const hidden = card('', hiddenLineHTML(f.hidden.length));
  const genres = card(tr('Genres à ne jamais proposer'), chips, {
    desc: tr('Les titres de ces genres sortent de l’accueil (films et séries).'),
    aside: '<div class="hm-aside"><span class="set-badge' + (n ? ' is-on' : '') + '" data-genre-count aria-live="polite">' + genreCountText(n) + '</span>' +
      '<button type="button" class="btn btn-ghost btn-sm" data-genres-reset' + (n ? '' : ' disabled') + '>' + tr('Tout réinitialiser') + '</button></div>',
  });
  return info + ownedCardHTML() + hidden + genres;
}

/** « Seulement ce que je possède » : utile quand les seules sources sont Plex, Jellyfin, un disque… Avec une extension Stremio, tout reste affiché. */
function ownedCardHTML() {
  const open = sourceMode() === 'open';
  return card('', switchRow(tr('Seulement ce que je possède'),
    open
      ? tr('Une extension Stremio est active : tout le catalogue reste affiché. Sans extension, l’accueil ne montre que les films et séries de ta médiathèque (Plex, Jellyfin, disque…).')
      : tr('L’accueil ne montre que les films et séries présents dans ta médiathèque (Plex, Jellyfin, disque…).'),
    getOwnedOnly(), 'data-set-pref="owned-only"' + (open ? ' disabled' : '')));
}

/** Remet à jour le compteur de genres, le bouton de réinitialisation et la ligne des titres masqués. */
function refreshHome(root: Element | null) {
  const scope = root || document;
  const n = genreCount();
  const badge = scope.querySelector('[data-genre-count]');
  if (badge) { badge.textContent = genreCountText(n); badge.classList.toggle('is-on', n > 0); }
  const reset = scope.querySelector<HTMLButtonElement>('[data-genres-reset]');
  if (reset) reset.disabled = n === 0;
  const line = scope.querySelector('[data-home-hidden]');
  if (line) line.outerHTML = hiddenLineHTML(currentFilters().hidden.length); // eslint-disable-line laststream/no-html-sink -- gabarit fixe, compte numérique
}

document.addEventListener('click', (e) => {
  const t = e.target instanceof Element ? e.target : null;
  if (!t || isKidProfile()) return;
  const gc = t.closest<HTMLElement>('[data-ban-genre]');
  if (gc) {
    e.preventDefault();
    const on = gc.getAttribute('aria-checked') !== 'true';
    gc.setAttribute('aria-checked', String(on));
    setGenreBanned((gc.dataset.banGenre as string).split(',').map(genreKeyOf), on);
    refreshHome(gc.closest('.set-panel'));
    return;
  }
  if (t.closest('[data-genres-reset]')) {
    e.preventDefault();
    const panel = t.closest('.set-panel');
    setGenreBanned([...bannedGenreIds()], false);
    if (panel) panel.querySelectorAll('[data-ban-genre]').forEach((c) => c.setAttribute('aria-checked', 'false'));
    refreshHome(panel);
    toast(tr('Genres réinitialisés'));
    return;
  }
});
