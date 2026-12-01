/* Recherche en langage naturel (LAST-1689), chargée à la demande par search.js : la phrase part à /lt/describe
 * (l'IA propose quelques titres, résolus via TMDB côté serveur, avec cache partagé) puis s'affiche en tête des résultats,
 * chaque titre avec ce qui correspond à la description. */
import { postLt } from '../data/lt';
import { getLocale, t as tr } from '../i18n';
import { filterAvailable } from './avail.js';
import { register, toItem } from './catalog.js';
import { IMG } from './constants.js';
import { esc } from './util.js';

/** Délai côté client : le serveur coupe l'appel au modèle à 15 s, plus la résolution TMDB. */
const DESCRIBE_TIMEOUT_MS = 25_000;
const LANGUAGE = /^[a-z]{2,3}(-[A-Z]{2})?$/;

/** Langue envoyée au serveur pour les raisons et les titres : celle de l'interface, sinon l'anglais. */
const languageOf = () => {
  const code = getLocale();
  return LANGUAGE.test(code) ? code : 'en';
};

/**
 * Titres trouvés pour `query`, déjà filtrés par `keep` (affiche, profil enfant…) puis par la disponibilité, et
 * enregistrés (fiche ouvrable). Échec du serveur : l'erreur remonte (code `ai_quota` compris).
 */
export async function describeItems(query, keep) {
  const json = await postLt('describe', { query, language: languageOf() }, { timeoutMs: DESCRIBE_TIMEOUT_MS });
  const raws = keep(Array.isArray(json && json.items) ? json.items : []);
  return filterAvailable(raws.map((r) => register(toItem(r, r.media_type))));
}

/** Une suggestion : affiche, titre, type et année, puis ce qui correspond à la description. */
function itemHtml(it) {
  const meta = [it.type === 'tv' ? tr('Série') : tr('Film'), it.year].filter(Boolean).join(' · ');
  const poster = it.posterPath ? IMG('w185', it.posterPath) : '';
  return '<li><button type="button" class="srch-ai-item" data-open="' + esc(it.key) + '">' +
    '<span class="srch-ai-poster' + (poster ? '' : ' no-img') + '">' + (poster ? '<img src="' + esc(poster) + '" alt="" loading="lazy" decoding="async">' : '') + '</span>' +
    '<span class="srch-ai-text"><span class="srch-ai-name">' + esc(it.name) + '</span>' +
    '<span class="srch-ai-meta">' + esc(meta) + '</span>' +
    (it.reason ? '<span class="srch-ai-why">' + esc(it.reason) + '</span>' : '') + '</span></button></li>';
}

/** Section « D'après ta description » : liste des titres, du plus probable au moins probable. */
export function describeHtml(items) {
  return '<section class="srch-ai" aria-labelledby="srch-ai-h">' +
    '<div class="srch-ai-head"><span class="srch-ai-badge" aria-hidden="true">✦ ' + tr('IA') + '</span>' +
    '<h2 class="row-title" id="srch-ai-h">' + tr('D’après ta description') + '</h2></div>' +
    '<ul class="srch-ai-list" data-nav>' + items.map(itemHtml).join('') + '</ul></section>';
}
