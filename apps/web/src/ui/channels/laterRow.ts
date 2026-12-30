import { laterCardHTML } from './cards';
import { getLaterVideos, loadChannels, onChannelsChange } from '../../data/channels';
import { t as tr } from '../../i18n';

let unsub: (() => void) | null = null;

function paint(host: Element) {
  const list = getLaterVideos();
  // eslint-disable-next-line laststream/no-html-sink
  host.innerHTML = list.length
    ? '<section class="row-section" aria-labelledby="h-lib-videos"><h2 class="row-title" id="h-lib-videos">' + tr('Vidéos') +
      ' <span class="ch-sub">' + list.length + '</span></h2><div class="ch-row" data-nav>' + list.map(laterCardHTML).join('') + '</div></section>'
    : '';
}

export function mountLaterVideos(host: Element) {
  paint(host);
  void loadChannels().then(() => { if (host.isConnected) paint(host); });
  unsub?.();
  unsub = onChannelsChange(() => {
    if (host.isConnected) paint(host);
    else { unsub?.(); unsub = null; }
  });
}
