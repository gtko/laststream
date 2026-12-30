const YT_IFRAME = /^https:\/\/(www\.)?youtube(-nocookie)?\.com\//;

export function silenceYoutubeIframes(root: ParentNode): number {
  let n = 0;
  for (const fr of Array.from(root.querySelectorAll<HTMLIFrameElement>('iframe'))) {
    if (!YT_IFRAME.test(fr.src)) continue;
    try {
      fr.contentWindow?.postMessage(JSON.stringify({ event: 'command', func: 'stopVideo', args: [] }), new URL(fr.src).origin);
    } catch (_) {}
    fr.src = 'about:blank';
    fr.remove();
    n++;
  }
  return n;
}
