import { postLt, ltHealth } from '../data/lt';
import { ltUrl } from '../data/config';
import { analyzeUrl } from './skip';
import { serverBase } from './server';
import { thumbsAllowed, thumbSource } from './thumbs';
import { ThumbFeed, serverHasThumbs } from './thumbfeed';
import { createRangeFetch, parseDebridUrl } from '../sources/debrid/http';
import { makeLocalFeed, webCodecsAvailable, IdbThumbStore, stableSourceId } from '../thumbs';
import { knownBandwidthKbps } from '../sources/load';
import { S, storeGet, THUMBS_KEY } from './sessionState';
import type { LocalFeed } from '../thumbs/feed';
import type { PlayerEngine, PlayerSession, PlayerUI } from './sessionTypes';

const engineOf = (): PlayerEngine => (S.P as PlayerSession).engine as PlayerEngine;

let addonThumbs = false;
let rangeLocal: LocalFeed | null = null;
let rangeStore: IdbThumbStore | null = null;

export function thumbSourceOf(p: PlayerSession | null): ReturnType<typeof thumbSource> {
  return thumbSource({ engine: p && p.choice ? p.choice.engine : null, hasMedia: !!(p && p.mediaUrl), serverUp: !!(p && p.mediaUp), forceHls: !!(p && p.forceHls), addon: addonThumbs, range: rangeUrlOf(p) !== null && webCodecsAvailable() });
}

function thumbMediaUrl(p: PlayerSession | null): string | null {
  const u = p && p.mediaUrl;
  if (!u) return null;
  return analyzeUrl(u, serverBase()) || (/^https?:/i.test(u) ? u : null);
}

function rangeUrlOf(p: PlayerSession | null): string | null {
  const u = thumbMediaUrl(p);
  return u && parseDebridUrl(u) ? u : null;
}

const rangeHttp = createRangeFetch();

function playerBuffering(): boolean {
  try { return !!S.P && !!S.P.engine && S.P.engine.state().buffering === true; } catch (_) { return false; }
}

export function thumbsAllowedNow(): boolean {
  return !!S.P && !!S.P.view && !!S.P.engine && thumbsAllowed({
    enabled: storeGet(THUMBS_KEY) !== '0', hasSource: thumbSourceOf(S.P).mode !== 'none', duration: S.P.engine.state().duration,
    bandwidthKbps: knownBandwidthKbps(), torrentBuffering: playerBuffering(),
  });
}

export function addonThumb(t: number): void {
  const img = (S.ui as PlayerUI).thumbImg;
  if (!thumbsAllowedNow()) { img.hidden = true; return; }
  if (!S.feed) {
    S.feed = new ThumbFeed({
      register: async () => {
        const url = thumbMediaUrl(S.P);
        if (!url || !S.P) return null;
        const st = engineOf().state();
        const r = await postLt('thumbs', { url, duration: Math.round(st.duration), start: Math.round(st.time) });
        return r && typeof r.key === 'string' ? r.key : null;
      },
      imageUrl: (key, index) => ltUrl('thumbs/' + key + '/' + index + '.webp'),
      fetchFn: (url, init) => fetch(url, init),
      makeUrl: (blob) => URL.createObjectURL(blob),
      revokeUrl: (url) => { try { URL.revokeObjectURL(url); } catch (_) {} },
      wait: (ms, signal) => new Promise((resolve) => { const id = setTimeout(resolve, ms); signal.addEventListener('abort', () => { clearTimeout(id); resolve(); }, { once: true }); }),
      onReady: (index, url) => { if (S.feed && S.feed.targetIndex === index) { img.src = url; img.hidden = false; } },
    });
  }
  const url = S.feed.request(t, engineOf().state().duration);
  if (url) { img.src = url; img.hidden = false; } else img.hidden = true;
}

export function rangeThumb(t: number): void {
  const img = (S.ui as PlayerUI).thumbImg;
  if (!thumbsAllowedNow()) { img.hidden = true; return; }
  if (!S.rangeFeed) {
    rangeStore = new IdbThumbStore();
    S.rangeFeed = new ThumbFeed({
      register: async (signal) => {
        const stream = S.P && S.P.view ? S.P.view.stream : null;
        const url = rangeUrlOf(S.P);
        const sourceId = url ? stableSourceId({ infoHash: stream && stream.infoHash, fileIdx: stream && stream.fileIdx, url }) : null;
        if (!sourceId) return null;
        rangeLocal = makeLocalFeed({
          sourceId, store: rangeStore as IdbThumbStore, fetchFn: rangeHttp, isBuffering: playerBuffering,
          resolve: async () => { const current = rangeUrlOf(S.P); return current ? { url: current } : null; },
        });
        return rangeLocal.register(signal);
      },
      imageUrl: (key, index) => (rangeLocal as LocalFeed).imageUrl(key, index),
      fetchFn: (url, init) => (rangeLocal as LocalFeed).fetchFn(url, init),
      maxParallel: 2,
      makeUrl: (blob) => URL.createObjectURL(blob),
      revokeUrl: (url) => { try { URL.revokeObjectURL(url); } catch (_) {} },
      wait: (ms, signal) => new Promise((resolve) => { const id = setTimeout(resolve, ms); signal.addEventListener('abort', () => { clearTimeout(id); resolve(); }, { once: true }); }),
      onReady: (index, url) => { if (S.rangeFeed && S.rangeFeed.targetIndex === index) { img.src = url; img.hidden = false; } },
    });
  }
  const url = S.rangeFeed.request(t, engineOf().state().duration);
  if (url) { img.src = url; img.hidden = false; } else img.hidden = true;
}

export function cancelAddonThumb(): void {
  if (S.rangeFeed) S.rangeFeed.cancel();
  if (S.feed) S.feed.cancel();
  if (S.ui && S.ui.thumbImg) S.ui.thumbImg.hidden = true;
}

export function refreshAddonThumbs(): void {
  if (addonThumbs) return;
  ltHealth().then((h) => { addonThumbs = serverHasThumbs(h); if (S.ui) S.ui.refreshPanel(); }).catch(() => undefined);
}
