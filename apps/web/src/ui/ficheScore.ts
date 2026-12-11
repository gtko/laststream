/* Note d'ensemble de la fiche (LAST-1695) : score sur 10 dans un anneau, appréciation, nombre de sources, avis en 3 mots
 * (« drôle, touchant, long », demandé à l'IA à l'ouverture de la fiche) et les puces de chaque site (visibles sur la fiche, repliées sur l'accueil).
 * Chargé à la demande par fillRatings (ficheSections.js) : hors du démarrage. */
import '../styles/ficheScore.css';
import { getLocale, t } from '../i18n';
import type { ScoreSummary } from '../data/ratingSummary';
import type { vibe as vibeApi } from '../data/lt';

type Esc = (s: unknown) => string;
type Vibe = typeof vibeApi;
/** Titre affiché : seuls l'identifiant TMDB et le type servent (avis en 3 mots). */
type ScoreTitle = { id?: number | string | null; type?: string };
/** Ce que l'appelant prépare pour le bloc du score. */
interface ScoreInput {
  m: ScoreTitle; summary: ScoreSummary; score: string; detail: string; alive: () => boolean; vibe: Vibe; esc: Esc;
  /** Puces de chaque site affichées d'emblée, sans bouton « Détail » (fiche) ; repliées sinon (bandeau d'accueil). */
  open?: boolean;
}

/** Nom affiché de chaque source de notes. */
const SOURCE_NAMES: Record<string, string> = {
  imdb: 'IMDb', rottentomatoes: 'Rotten Tomatoes', rottentomatoes_audience: t('Rotten Tomatoes, public'), metacritic: 'Metacritic',
  letterboxd: 'Letterboxd', tmdb: 'TMDB', trakt: 'Trakt',
};

/** Bloc : anneau du score, appréciation, avis en 3 mots (rempli ensuite), sources, puces de chaque site (repliées derrière « Détail » sauf `open`). */
function scoreBlock(s: ScoreSummary, score: string, esc: Esc, chips: { detail: string; open: boolean }) {
  const title = t('Note d’ensemble sur 10, moyenne de : {names}', { names: s.keys.map((k) => SOURCE_NAMES[k] || k).join(', ') });
  return '<div class="score-sum tone-' + s.tone + '" title="' + esc(title) + '">' +
    '<span class="ss-ring" aria-hidden="true" style="--p:' + Math.round(s.score * 10) + '"><strong>' + score + '</strong></span>' +
    '<span class="ss-text"><span class="ss-label">' + esc(s.label) + '<span class="sr-only"> : ' + esc(t('{score} sur 10', { score: score })) + '</span></span>' +
    '<span class="ss-vibe" data-vibe hidden></span>' +
    '<span class="ss-src">' + esc(s.sources > 1 ? t('d’après {n} notes', { n: s.sources }) : t('d’après 1 note')) + '</span></span>' +
    detailHTML(chips.detail, esc, chips.open);
}

/** Fin du bloc : bouton « Détail » (repli seulement) puis puces de chaque site, cachées tant que le bouton n'est pas pressé. */
function detailHTML(detail: string, esc: Esc, open: boolean) {
  if (!detail) return '</div>';
  if (open) return '</div><ul class="rates ss-detail" aria-label="' + esc(t('Détail des notes')) + '">' + detail + '</ul>';
  return '<button type="button" class="link-btn ss-more" data-rates-more aria-expanded="false">' + esc(t('Détail')) + '</button></div>' +
    '<ul class="rates ss-detail" aria-label="' + esc(t('Détail des notes')) + '" hidden>' + detail + '</ul>';
}

/**
 * Remplit le bloc des notes de la fiche (`slot`) puis demande l'avis en 3 mots. Tout ce qui vient du démarrage est passé
 * par l'appelant (résumé, score formaté, puces déjà construites, appel /lt/vibe, esc) : ce module n'importe rien du premier chargement,
 * sinon le découpage en morceaux du démarrage change et grossit. `alive()` : la fiche est toujours affichée.
 */
export function renderScore(host: Element, { m, summary, score, detail, alive, vibe, esc, open = false }: ScoreInput) {
  const slot = host as HTMLElement;
  // eslint-disable-next-line laststream/no-html-sink -- nombres et libellés fixes passés par esc(), puces de ratingList (nombres et icônes fixes)
  slot.innerHTML = scoreBlock(summary, score, esc, { detail, open });
  slot.hidden = false;
  const more = slot.querySelector('[data-rates-more]');
  const list = slot.querySelector<HTMLElement>('.ss-detail');
  if (more && list) {
    more.addEventListener('click', () => {
      list.hidden = !list.hidden;
      more.setAttribute('aria-expanded', String(!list.hidden));
    });
  }
  void fillVibe(slot, m, alive, vibe);
}

/** Avis en 3 mots déjà reçus pendant la session (clé : type:id:langue). */
const vibeCache = new Map<string, string[]>();

/** Code de langue accepté par /lt/vibe (« fr », « pt-BR ») : la langue de l'interface, sinon ses deux premières lettres. */
function vibeLanguage() {
  const code = getLocale();
  if (/^[a-z]{2}(-[A-Z]{2})?$/.test(code)) return code;
  return /^[a-z]{2}/.test(code) ? code.slice(0, 2) : 'en';
}

/** « Drôle, touchant, long » sous le score : demandé à l'ouverture de la fiche seulement, puis gardé. */
async function fillVibe(slot: HTMLElement, m: ScoreTitle, alive: () => boolean, vibe: Vibe) {
  const box = slot.querySelector<HTMLElement>('[data-vibe]');
  if (!box || !m.id || (m.type !== 'movie' && m.type !== 'tv')) return;
  const lang = vibeLanguage();
  const key = m.type + ':' + m.id + ':' + lang;
  let words = vibeCache.get(key);
  if (!words) {
    try {
      words = (await vibe(m.type, m.id, lang)).words as string[] | undefined;
      if (Array.isArray(words) && words.length) vibeCache.set(key, words);
    } catch (_) { return; } // IA non configurée ou indisponible : le score suffit
  }
  if (!alive() || !Array.isArray(words) || !words.length) return;
  box.textContent = words.join(', ');
  box.hidden = false;
}
