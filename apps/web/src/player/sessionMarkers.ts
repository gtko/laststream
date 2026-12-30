import { createRangeFetch, parseDebridUrl } from '../sources/debrid/http';
import { normalizeSkip } from './skip';
import { syncNative } from './sessionNative';
import { S } from './sessionState';
import type { MarkerInput } from './fileMarkersLoad';
import type { SkipSegment } from './skip';
import type { PlayerSession } from './sessionTypes';

type RangeFetchFn = ReturnType<typeof createRangeFetch>;

let rangeHttp: RangeFetchFn | null = null;
const debridRange = (url: string): RangeFetchFn | null => (parseDebridUrl(url) ? (rangeHttp = rangeHttp || createRangeFetch()) : null);

function apply(p: PlayerSession): void {
  const out: SkipSegment[] = [];
  const kinds = new Set<string>();
  for (const layer of [p.ownSegments || [], p.fileSegments || [], p.remoteSegments || []]) {
    const add = layer.filter((s) => !kinds.has(s.kind));
    out.push(...add);
    for (const s of add) kinds.add(s.kind);
  }
  p.segments = out.sort((a, b) => a.start - b.start);
  if (S.P === p) syncNative();
}

export function setOwnSegments(p: PlayerSession, segments: SkipSegment[]): void {
  p.ownSegments = segments;
  apply(p);
}

export function setRemoteSegments(p: PlayerSession, resp: unknown): void {
  p.remoteSegments = normalizeSkip(resp);
  apply(p);
}

export function maybeLoadFileMarkers(st: { duration: number }): void {
  const p = S.P;
  if (!p || !p.view || !p.mediaUrl || !(st.duration > 0) || p.markersFor === p.mediaUrl) return;
  const url = p.mediaUrl;
  p.markersFor = url;
  if (p.fileSegments && p.fileSegments.length) { p.fileSegments = []; apply(p); }
  p.fileChapters = [];
  const stream = (p.view.stream || null) as MarkerInput['stream'] & { url?: unknown };
  import('./fileMarkersLoad').then(({ chapterCandidate, loadFileMarkers }) => {
    const played = chapterCandidate(url) || !stream || typeof stream.url !== 'string' ? url : stream.url;
    return loadFileMarkers({ url: played, stream, duration: st.duration }, debridRange);
  }).then(({ segments, named }) => {
    if (S.P !== p || p.markersFor !== url) return;
    p.fileChapters = named;
    if (!segments.length) return;
    p.fileSegments = segments;
    apply(p);
  }).catch(() => undefined);
}
