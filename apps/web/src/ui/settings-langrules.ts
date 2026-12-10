/*
 * Règles de langue du profil (LAST-1681), dans « Audio et sous-titres » : « Toujours dans ma langue » (activé d'office sur
 * un profil enfant), un choix simple par genre (animes, dessins animés, documentaires, séries) et les langues retenues
 * par série. Le moteur est dans data/langPrefs.ts (`resolveTitleLangPrefs`) ; il oriente la source recommandée et les
 * pistes audio / sous-titres choisies au lancement, sur tous les lecteurs.
 */
import { dubOnlyOf, GENRE_KINDS, getLangPrefs, setLangPrefs, type GenreKind, type LangPrefs } from '../data/langPrefs';
import { genrePresetOf, GENRE_PRESETS, setGenrePreset, type GenrePreset } from '../data/langRules';
import { isKidProfile, pushPrefs } from '../data/auth';
import { forgetAllMemory, rememberedCount } from '../player/memory';
import { card, fieldRow, rowHTML, switchRow } from './settings-ui.js';
import { detailEl, toast } from './dom.js';
import { esc } from './util.js';
import { t as tr, tn } from '../i18n';

/** Libellé et exemple de chaque genre. */
const GENRE_LABELS: Record<GenreKind, [string, string]> = {
  anime: [tr('Animés'), tr('Titres d’animation japonais.')],
  cartoon: [tr('Dessins animés'), tr('Animation et programmes jeunesse, hors animés.')],
  docs: [tr('Documentaires'), ''],
  series: [tr('Séries'), tr('Toutes les autres séries.')],
};

function presetSelect(kind: GenreKind, lp: LangPrefs, disabled: boolean) {
  const current = genrePresetOf(lp[kind], lp);
  const opts: string[][] = GENRE_PRESETS.map(([c, l]) => [c, l]);
  // Ancien réglage détaillé (section Anime d'avant) : gardé tel quel tant qu'on ne choisit pas autre chose.
  if (current === 'custom') opts.push(['custom', tr('Personnalisé')]);
  return (id: string) => '<select class="set-input" id="' + id + '" data-set-pref="lang-rule" data-kind="' + kind + '"' + (disabled ? ' disabled' : '') + '>' +
    opts.map(([c, l]) => '<option value="' + c + '"' + (c === current ? ' selected' : '') + '>' + esc(l) + '</option>').join('') + '</select>';
}

function memoryLine() {
  const n = rememberedCount();
  return n ? tn(n, '{n} titre retenu.', '{n} titres retenus.', { n }) : tr('Aucun titre retenu pour l’instant.');
}

/** Carte « Règles de langue ». */
export function langRulesCard() {
  const lp = getLangPrefs();
  const dub = dubOnlyOf(lp, isKidProfile());
  return card(tr('Règles de langue'),
    switchRow(tr('Toujours dans ma langue'), tr('Version doublée pour tous les titres, les règles ci-dessous sont ignorées. Activé d’office sur les profils enfants.'), dub, 'data-set-pref="lang-dubonly"') +
    GENRE_KINDS.map((k) => fieldRow(GENRE_LABELS[k][0], GENRE_LABELS[k][1], presetSelect(k, lp, dub))).join('') +
    rowHTML(tr('Langue retenue par série'), tr('Change la langue ou les sous-titres pendant un épisode : les épisodes suivants les reprennent, sur tous tes appareils.') + ' ' + memoryLine(),
      () => '<button type="button" class="btn btn-ghost btn-sm" data-set-forget-lang' + (rememberedCount() ? '' : ' disabled') + '>' + esc(tr('Tout oublier')) + '</button>'),
  { desc: tr('Du plus fort au plus faible : la langue retenue pour une série, puis la règle de son genre, puis les réglages ci-dessus.'), attrs: 'data-lang-rules-card' });
}

function refreshCard() {
  const el = (detailEl as HTMLElement).querySelector('[data-lang-rules-card]');
  // eslint-disable-next-line laststream/no-html-sink -- carte construite ici, chaque texte passe par esc()
  if (el) el.outerHTML = langRulesCard();
}

/** Interrupteur de la carte ; vrai s'il a été traité. */
export function langRulesToggle(pref: string, on: boolean) {
  if (pref !== 'lang-dubonly') return false;
  setLangPrefs({ dubOnly: on });
  pushPrefs();
  refreshCard();
  return true;
}

/** Liste d'un genre ; vrai si elle a été traitée. */
export function langRulesChange(el: HTMLElement) {
  if (el.dataset.setPref !== 'lang-rule') return false;
  const kind = el.dataset.kind as GenreKind;
  if (GENRE_KINDS.includes(kind)) {
    setGenrePreset(kind, (el as HTMLSelectElement).value as GenrePreset);
    pushPrefs();
  }
  return true;
}

/** Bouton « Tout oublier » ; vrai s'il a été traité. */
export function langRulesClick(target: Element) {
  if (!target.closest('[data-set-forget-lang]')) return false;
  forgetAllMemory();
  toast(tr('Langues retenues oubliées'));
  refreshCard();
  return true;
}
