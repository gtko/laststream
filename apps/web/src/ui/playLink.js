/* Lecture d'un lien direct (LAST-1677), chargée à la demande depuis « Ma médiathèque » : la source est mise en forme comme
 * celles des extensions, puis lancée comme un titre d'extension (progression à part, jamais mêlée aux fiches TMDB). */
import { toSourceViews, withWebPlayback } from '../sources/info';
import { browserCaps, inShell } from '../player/caps';
import { playSource } from '../player/session.js';

/**
 * @param {import('../data/stream').Stream} stream
 * @param {{ id: string, name: string }} title
 * @param {HTMLElement | null} opener
 */
export function playLinkStream(stream, title, opener) {
  const views = withWebPlayback(toSourceViews([stream]), inShell() ? null : browserCaps());
  const request = { type: 'movie', id: title.id, name: title.name, key: 'link:' + title.id, season: null, episode: null, addon: { key: 'link', base: 'link', type: 'movie', id: title.id, title: title.name } };
  return playSource(request, views, views[0], opener);
}
