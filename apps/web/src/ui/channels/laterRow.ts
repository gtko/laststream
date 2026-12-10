/* Ma liste > « À regarder plus tard » : les vidéos YouTube mises de côté, à côté des films et séries (LAST-1738).
 * Chargé à la demande quand l'onglet s'ouvre et que le flag « youtube-twitch » est actif. Une vidéo vue en entier part
 * d'elle-même (voir page.js), comme un film. */
import { laterCardHTML } from './cards';
import { getLaterVideos, loadChannels, onChannelsChange } from '../../data/channels';
import { t as tr } from '../../i18n';

let unsub: (() => void) | null = null;

function paint(host: Element) {
  const list = getLaterVideos();
  // eslint-disable-next-line laststream/no-html-sink -- contenu échappé dans cards.js
  host.innerHTML = list.length
    ? '<section class="row-section" aria-labelledby="h-lib-videos"><h2 class="row-title" id="h-lib-videos">' + tr('Vidéos') +
      ' <span class="ch-sub">' + list.length + '</span></h2><div class="ch-row" data-nav>' + list.map(laterCardHTML).join('') + '</div></section>'
    : '';
}

/** Pose la rangée dans `host` et la tient à jour (ajout depuis l'accueil, retrait une fois vue, autre appareil). */
export function mountLaterVideos(host: Element) {
  paint(host);
  void loadChannels().then(() => { if (host.isConnected) paint(host); });
  unsub?.();
  unsub = onChannelsChange(() => {
    if (host.isConnected) paint(host);
    else { unsub?.(); unsub = null; }
  });
}
