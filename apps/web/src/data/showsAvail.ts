import { filterDocsAvailable, type DocsAvailDeps, type Ep } from './docsAvail';
import { showDetail, type ShowDetail, type ShowEntry } from './showsApi';

export const SHOW_NS = 'show';
const PER_END = 3;

export function probeEpisodes(d: Pick<ShowDetail, 'seasons' | 'last'>): Ep[] {
  const out: Ep[] = [];
  const add = (s: number, e: number): void => { if (e >= 1 && !out.some(([a, b]) => a === s && b === e)) out.push([s, e]); };
  if (d.last && d.last.season > 0) for (let i = 0; i < PER_END; i++) add(d.last.season, d.last.episode - i);
  const first = [...d.seasons].filter((s) => s.count > 0).sort((a, b) => a.number - b.number)[0];
  if (first) for (let e = 1; e <= Math.min(PER_END, first.count); e++) add(first.number, e);
  if (!out.length) add(1, 1);
  return out;
}

export interface ShowsAvailOpts {
  deps?: DocsAvailDeps;
  deadlineMs?: number;
  onAbsent?: (id: number) => void;
  detail?: (id: number) => Promise<Pick<ShowDetail, 'seasons' | 'last'>>;
}

export async function filterShowsAvailable(shows: readonly ShowEntry[], opts: ShowsAvailOpts = {}): Promise<ShowEntry[]> {
  const detail = opts.detail ?? showDetail;
  const items = shows.filter((s) => !s.epg && typeof s.id === 'number').map((s) => ({
    type: 'tv' as const, id: s.id, key: String(s.id), ns: SHOW_NS, show: s,
    episodes: async () => probeEpisodes(await detail(Number(s.id))),
  }));
  const kept = await filterDocsAvailable(items, items.length, opts.deps, {
    deadlineMs: opts.deadlineMs, onAbsent: (key) => opts.onAbsent?.(Number(key)),
  });
  return kept.map((it) => it.show);
}

export interface ReplayAvail {
  keep: (list: readonly ShowEntry[]) => Promise<void>;
  visible: (list: readonly ShowEntry[]) => ShowEntry[];
  onChange: () => void;
}

export function replayAvail(delayMs = 400, opts: Omit<ShowsAvailOpts, 'onAbsent'> = {}): ReplayAvail {
  const ok = new Set<number | string>();
  const absent = new Set<number>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const self: ReplayAvail = {
    onChange: () => {},
    keep: async (list) => {
      const kept = await filterShowsAvailable(list, { ...opts, onAbsent: (id) => {
        absent.add(id);
        if (timer === undefined) timer = setTimeout(() => { timer = undefined; self.onChange(); }, delayMs);
      } });
      kept.forEach((s) => ok.add(s.id));
    },
    visible: (list) => list.filter((s) => ok.has(s.id) && !(typeof s.id === 'number' && absent.has(s.id))),
  };
  return self;
}
