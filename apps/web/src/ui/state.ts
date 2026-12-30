import type { Json } from '../data/lt';
import type { MediaEl, Preview } from './preview';
import type { PersonPage } from './person';
import type { SeasonEp } from './ficheSections';
import type { StreamingService } from './services';

export const state = {
  status: 'loading',
  data: (null as Json),
  details: new Map(),
  byKey: new Map(),
  ai: ({ status: 'idle', items: [] } as { status: string, items: Json[], date?: string }),
  dwell: { timer: (null as ReturnType<typeof setTimeout> | null), el: (null as MediaEl | null) },
  preview: (null as Preview | null),
  lastFocus: (null as Element | null),
  inDetail: false,
  homeScroll: 0,
  depth: 0,
  token: 0,
  ficheKey: '',
  ficheName: '',
  model: (null as Json),
  searchQ: '',
  kind: '',
  libView: ({ type: 'all', sort: 'date' } as { type: string, sort: string, avail?: boolean }),
  libMode: 'later',
  scrolls: new Map(), curHash: '', popping: false, restoreY: null as number | null, pp: (null as PersonPage | null),
  top10: new Map(),
  topBadge: new Map(),
  upcoming: (null as Json[] | null),
  seasonEps: (null as { n: number, eps: SeasonEp[] } | null),
  svcIO: (null as IntersectionObserver | null),
  svc: (null as { sv: StreamingService, type: string } | null),
  ctxMenu: (null as Json),
  ctxExtras: (undefined as Array<(t: Json) => Json[]> | undefined),
  dragRow: (null as { r: HTMLElement & { _wt?: unknown }, x: number, sl: number, moved: boolean } | null),
  reordering: false,
  suppressClick: false,
  modalFocus: (null as HTMLElement | null),
};

export function registerCtxItems(fn: (t: Json) => Json[]) {
  (state.ctxExtras || (state.ctxExtras = [])).push(fn);
}
