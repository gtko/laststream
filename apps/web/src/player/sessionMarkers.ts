/* Repères de saut de la session : ceux du fichier lu (serveur de médias, chapitres MKV) passent devant ceux de lastAddon. */
import { createRangeFetch, parseDebridUrl } from '../sources/debrid/http';
import { normalizeSkip } from './skip';
import { syncNative } from './sessionNative.js';
import { S } from './sessionState';
import type { MarkerInput } from './fileMarkersLoad';
import type { SkipSegment } from './skip';
import type { PlayerSession } from './sessionTypes';

type RangeFetchFn = ReturnType<typeof createRangeFetch>;

let rangeHttp: RangeFetchFn | null = null;
/** Hébergeur débridé : navigateur puis pont natif (CORS), comme les miniatures ; null pour les autres adresses. */
const debridRange = (url: string): RangeFetchFn | null => (parseDebridUrl(url) ? (rangeHttp = rangeHttp || createRangeFetch()) : null);

/**
 * Recalcule `p.segments` : repères posés à la main d'abord, puis ceux du fichier, puis lastAddon, chacun pour les types
 * que les précédents ne couvrent pas (voir mergeSegments).
 */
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

/** Repères posés à la main pour l'épisode (voir ownMarks.ts). */
export function setOwnSegments(p: PlayerSession, segments: SkipSegment[]): void {
  p.ownSegments = segments;
  apply(p);
}

/** Réponse de lastAddon (`/skip/...`) pour la session `p`. */
export function setRemoteSegments(p: PlayerSession, resp: unknown): void {
  p.remoteSegments = normalizeSkip(resp);
  apply(p);
}

/**
 * Une fois par fichier lu, dès que la durée est connue : repères du serveur de médias et chapitres du MKV. Une nouvelle source
 * (changement, bascule) relance la lecture des repères ; ceux de l'ancien fichier sont oubliés.
 */
export function maybeLoadFileMarkers(st: { duration: number }): void {
  const p = S.P;
  if (!p || !p.view || !p.mediaUrl || !(st.duration > 0) || p.markersFor === p.mediaUrl) return;
  const url = p.mediaUrl;
  p.markersFor = url;
  if (p.fileSegments && p.fileSegments.length) { p.fileSegments = []; apply(p); }
  p.fileChapters = [];
  // Source au format des addons : `mediaServer` n'existe que pour un Plex / Jellyfin / Emby.
  const stream = (p.view.stream || null) as MarkerInput['stream'] & { url?: unknown };
  // Chargé à la demande : hors du démarrage de l'app (budget de démarrage).
  import('./fileMarkersLoad').then(({ chapterCandidate, loadFileMarkers }) => {
    // Adresse lue par le moteur ; si c'est un flux HLS (conversion), le lien d'origine de la source.
    const played = chapterCandidate(url) || !stream || typeof stream.url !== 'string' ? url : stream.url;
    return loadFileMarkers({ url: played, stream, duration: st.duration }, debridRange);
  }).then(({ segments, named }) => {
    if (S.P !== p || p.markersFor !== url) return;
    p.fileChapters = named; // chapitres nommés : chapitres automatiques (LAST-1737)
    if (!segments.length) return;
    p.fileSegments = segments;
    apply(p);
  }).catch(() => undefined);
}
