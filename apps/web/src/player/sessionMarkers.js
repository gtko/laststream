/* Repères de saut de la session : ceux du fichier lu (serveur de médias, chapitres MKV) passent devant ceux de lastAddon. */
import { createRangeFetch, parseDebridUrl } from '../sources/debrid/http';
import { normalizeSkip } from './skip';
import { syncNative } from './sessionNative.js';
import { S } from './sessionState.js';

let rangeHttp = null;
/** Hébergeur débridé : navigateur puis pont natif (CORS), comme les miniatures ; null pour les autres adresses. */
const debridRange = (url) => (parseDebridUrl(url) ? (rangeHttp = rangeHttp || createRangeFetch()) : null);

/** Recalcule `p.segments` (fichier d'abord, puis lastAddon pour les types que le fichier ne couvre pas ; voir mergeSegments). */
function apply(p) {
  const own = p.fileSegments || [];
  const kinds = new Set(own.map((s) => s.kind));
  p.segments = [...own, ...(p.remoteSegments || []).filter((s) => !kinds.has(s.kind))].sort((a, b) => a.start - b.start);
  if (S.P === p) syncNative();
}

/** Réponse de lastAddon (`/skip/...`) pour la session `p`. */
export function setRemoteSegments(p, resp) {
  p.remoteSegments = normalizeSkip(resp);
  apply(p);
}

/**
 * Une fois par fichier lu, dès que la durée est connue : repères du serveur de médias et chapitres du MKV. Une nouvelle source
 * (changement, bascule) relance la lecture des repères ; ceux de l'ancien fichier sont oubliés.
 */
export function maybeLoadFileMarkers(st) {
  const p = S.P;
  if (!p || !p.view || !p.mediaUrl || !(st.duration > 0) || p.markersFor === p.mediaUrl) return;
  const url = p.mediaUrl;
  p.markersFor = url;
  if (p.fileSegments && p.fileSegments.length) { p.fileSegments = []; apply(p); }
  p.fileChapters = [];
  const stream = p.view.stream || null;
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
