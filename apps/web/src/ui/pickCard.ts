/* Carte « Pas d'idée pour ce soir ? » de l'accueil : une humeur en un clic ouvre « Ce soir ? » (#/choisir/humeur/{id})
 * avec un titre déjà proposé. Code léger (au démarrage) : les humeurs sont recopiées de data/pick.ts (identifiants et
 * libellés identiques), sans charger le module. */
import { t } from '../i18n';
import { clockAt } from '../data/endTime';

/** [identifiant data/pick.ts, libellé]. */
const MOODS: ReadonlyArray<readonly [string, string]> = [
  ['leger', t('Léger')], ['frissons', t('Frissons')], ['pleurer', t('Je veux pleurer')], ['adrenaline', t('Adrénaline')], ['evasion', t('Évasion')],
];

/** Phrase d'accroche selon l'heure : avant 22 h 30, un film fini avant minuit ; plus tard, un film court. */
export function pickLead(now: Date): string {
  const h = now.getHours();
  const time = clockAt(now.getTime());
  if (h >= 18 && h * 60 + now.getMinutes() < 22 * 60 + 30) return t('Il est {time}. Choisis une humeur, on te propose un titre fini avant minuit.', { time });
  if (h >= 18 || h < 5) return t('Il est {time}. Choisis une humeur, on te propose un titre court.', { time });
  return t('Choisis une humeur, on te propose un titre tout de suite.');
}

export function pickCardHTML(now: Date = new Date()): string {
  return '<section class="row-section pk-card" aria-labelledby="h-pick"><div class="pk-card-t">' +
    '<h2 class="row-title" id="h-pick">' + t('Pas d’idée pour ce soir ?') + '</h2><p>' + pickLead(now) + '</p></div>' +
    '<div class="pk-card-moods" data-nav>' +
    MOODS.map(([id, label]) => '<a class="pill" href="#/choisir/humeur/' + id + '" data-go>' + label + '</a>').join('') +
    '<a class="pill pk-card-more" href="#/choisir" data-go>' + t('Plus d’options') + '</a></div></section>';
}
