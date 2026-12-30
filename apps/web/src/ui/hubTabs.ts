import { channelsOn } from '../data/flags';
import { isKidProfile } from '../data/auth';
import { t as tr } from '../i18n';
import { esc } from './util';

const tvTabs = () => [
  ['direct', '#/tele', tr('En direct')],
  ['guide', '#/tv-live', tr('Guide TV')],
  ['soir', '#/tele/soir', tr('Ce soir')],
  ['emissions', '#/emissions', tr('Replay')],
];

const streamingTabs = () => [
  ['pour-toi', '#/streaming', tr('Pour toi')],
  ['live', '#/streaming/live', tr('En direct')],
  ['videos', '#/streaming/videos', tr('Vidéos')],
  ['chaines', '#/chaines', tr('Mes chaînes')],
  ['plus-tard', '#/streaming/plus-tard', tr('À regarder plus tard')],
];

function hubTabsHTML(label: string, tabs: string[][], current: string) {
  return '<nav class="hub-tabs" aria-label="' + esc(label) + '" data-nav>' + tabs.map(([id, href, text]) =>
    '<a href="' + href + '" data-hubtab class="hub-tab' + (id === current ? ' is-current" aria-current="page' : '') + '">' + esc(text) + '</a>').join('') + '</nav>';
}

export const tvTabsHTML = (current: string) => (isKidProfile() ? '' : hubTabsHTML(tr('Sections TV'), tvTabs(), current));

export const streamingTabsHTML = (current: string, hide: string[] = []) => (!channelsOn() || isKidProfile() ? '' : hubTabsHTML(tr('Sections Streaming'), streamingTabs().filter(([id]) => id === current || !hide.includes(id as string)), current));

document.addEventListener('click', (e) => {
  const a = e.target instanceof Element ? e.target.closest('a[data-hubtab]') : null;
  if (!a || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey || e.button !== 0) return;
  e.preventDefault();
  e.stopPropagation();
  const href = a.getAttribute('href') || '';
  if (href && href !== location.hash) location.replace(href);
}, true);
