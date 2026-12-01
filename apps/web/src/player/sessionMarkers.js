/* Repères de saut de la session : ceux du fichier lu (serveur de médias, chapitres MKV) passent devant ceux de lastAddon. */
import { mergeSegments } from './fileMarkers';
import { chapterCandidate, loadFileSegments } from './fileMarkersLoad';
import { normalizeSkip } from './skip';
import { syncNative } from './sessionNative.js';
import { S } from './sessionState.js';

/** Recalcule `p.segments` (fichier d'abord, puis lastAddon) et le pousse au lecteur natif. */
function apply(p) {
  p.segments = mergeSegments(p.fileSegments || [], p.remoteSegments || []);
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
  const stream = p.view.stream || null;
  // Adresse lue par le moteur ; si c'est un flux HLS (conversion), le lien d'origine de la source.
  const played = chapterCandidate(url) || !stream || typeof stream.url !== 'string' ? url : stream.url;
  loadFileSegments({ url: played, stream, duration: st.duration }).then((found) => {
    if (S.P !== p || p.markersFor !== url || !found.length) return;
    p.fileSegments = found;
    apply(p);
  }).catch(() => undefined);
}
