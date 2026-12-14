/**
 * Lecture qui démarre : toute bande-annonce YouTube encore dans la page (aperçu TV en fondu, héros, fiche, rangée) est
 * retirée. Cachée sous le lecteur, elle continuait de décoder (AV1 logiciel sur la box : ~2 cœurs) pendant tout le film.
 */
const YT_IFRAME = /^https:\/\/(www\.)?youtube(-nocookie)?\.com\//;

export function silenceYoutubeIframes(root: ParentNode): number {
  let n = 0;
  for (const fr of Array.from(root.querySelectorAll<HTMLIFrameElement>('iframe'))) {
    if (!YT_IFRAME.test(fr.src)) continue;
    try {
      fr.contentWindow?.postMessage(JSON.stringify({ event: 'command', func: 'stopVideo', args: [] }), new URL(fr.src).origin);
    } catch (_) { /* iframe fermée */ }
    fr.src = 'about:blank';
    fr.remove();
    n++;
  }
  return n;
}
