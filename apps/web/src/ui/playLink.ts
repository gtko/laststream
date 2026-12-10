/* Lecture d'un lien direct (LAST-1677), chargée à la demande depuis « Ma médiathèque » : la source est mise en forme comme
 * celles des extensions, puis lancée comme un titre d'extension (progression à part, jamais mêlée aux fiches TMDB). */
import { toSourceViews, withWebPlayback } from '../sources/info';
import { browserCaps, inShell } from '../player/caps';
import { playSource } from '../player/session';

import type { Stream } from '../data/stream';

/** Lance le lien `stream` du titre `title` (identifiant et nom affiché) ; `opener` reprend le focus à la fermeture. */
export function playLinkStream(stream: Stream, title: { id: string; name: string }, opener: HTMLElement | null) {
  const views = withWebPlayback(toSourceViews([stream]), inShell() ? null : browserCaps());
  const request = { type: 'movie', id: title.id, name: title.name, key: 'link:' + title.id, season: null, episode: null, addon: { key: 'link', base: 'link', type: 'movie', id: title.id, title: title.name } };
  return playSource(request, views, views[0], opener);
}
