import { toSourceViews, withWebPlayback } from '../sources/info';
import { browserCaps, inShell } from '../player/caps';
import { playSource } from '../player/session';

import type { Stream } from '../data/stream';

export function playLinkStream(stream: Stream, title: { id: string; name: string }, opener: HTMLElement | null) {
  const views = withWebPlayback(toSourceViews([stream]), inShell() ? null : browserCaps());
  const request = { type: 'movie', id: title.id, name: title.name, key: 'link:' + title.id, season: null, episode: null, addon: { key: 'link', base: 'link', type: 'movie', id: title.id, title: title.name } };
  return playSource(request, views, views[0], opener);
}
