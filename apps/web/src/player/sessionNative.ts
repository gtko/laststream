import { wantedSubLang } from '../data/langPrefs';
import { whoOffered } from './sessionWho';
import { userStore } from '../data/userStore';
import { POLL_EVERY_MS, pollSources, recommendFor, sourceLangFor } from '../sources/load';
import { originSummary } from '../sources/info';
import { badSources, getMemory, remember, sourceKey } from './memory';
import { toNativeEpisodes, toNativeSegments, toNativeSources } from './native';
import { getBufferLevel, vlcNetworkCachingMs } from './bufferLevel';
import { playView } from './sessionPlay';
import { langLabel, langUpgradeOf } from './langUpgrade';
import { S, activeLangPrefs, audioPreference, badKey, headingFor, langPrefsOf, nextRef, originalLangOf, sourceLine } from './sessionState';
import { t } from '../i18n';
import { effectiveSubMode } from './sessionTracks';
import type { NativeEngine } from './engines';
import type { PlayerSession, PlayerUI } from './sessionTypes';

interface NativePick { kind?: string; lang?: string; id?: unknown; position?: unknown }

const openSession = (): PlayerSession => S.P as PlayerSession;


export function onNativeTrack(d: NativePick | null): void {
  if (!S.P || !d) return;
  if (!S.P.applier.done || Date.now() - S.P.autoAppliedAt < 2500) return;
  S.P.applier.markManual();
  if (d.kind === 'audio' && d.lang) remember(S.P.req.key, { audio: d.lang });
  if (d.kind === 'sub') remember(S.P.req.key, { sub: d.lang && d.lang !== 'off' ? d.lang : 'off' });
}

export function onNativeSource(d: NativePick | null): void {
  const p = S.P;
  if (!p || !d) return;
  const v = p.views.find((x) => String(x.index) === String(d.id));
  if (!v) return;
  if (p.view && v.index === p.view.index) return;
  p.attempts = 0;
  p.tried = new Set();
  playView(v, Number(d.position) > 5 ? Number(d.position) : 0);
}

function nativeLists() {
  const p = openSession();
  const sources = toNativeSources(p.views, p.view ? p.view.index : null, (v) => sourceLine(v) + (v.status === 'cached' ? ' ⚡' : ''), (v) => originSummary(v.origins, 2));
  const episodes = p.req.type === 'tv' && p.cur.season != null
    ? toNativeEpisodes(p.seasons, p.episodes, p.cur, (sn, ep) => {
      const pr = userStore.getProgress(p.req.key, sn, ep);
      return { watched: userStore.isWatched(p.req.key, sn, ep), progress: pr && pr.duration ? pr.position / pr.duration : 0 };
    })
    : null;
  return { sources, episodes };
}

export function offerLangUpgrade(p: PlayerSession): void {
  if (S.P !== p || !p.engine || !p.langFallback || p.langUpgradeOffered) return;
  const lp = langPrefsOf(p);
  const orig = originalLangOf(p) || undefined;
  const bad = badSources(badKey(p));
  const ok = p.views.filter((v) => !bad.has(sourceKey(v)));
  const target = langUpgradeOf({ fallbackKey: p.langFallback, offered: p.langUpgradeOffered, current: p.view }, recommendFor(ok, null, orig, undefined, lp), sourceKey);
  if (!target) return;
  p.langUpgradeOffered = true;
  const lang = langLabel(sourceLangFor(lp, orig));
  const ui = S.ui as PlayerUI;
  ui.toast(t('Une source en {lang} vient d’arriver', { lang }), 15000, {
    label: t('Passer en {lang}', { lang }),
    run: () => {
      if (S.P !== p || !p.engine) return;
      p.attempts = 0;
      p.tried = new Set();
      playView(target, Math.max(0, p.engine.state().time || 0));
    },
  });
}

export async function pollMoreSources(p: PlayerSession): Promise<void> {
  const token = p.token;
  const seq = (p.pollSeq = (p.pollSeq || 0) + 1);
  let cur = p.loaded;
  for (let i = 0; cur && cur.pending && cur.pending.length && i < 8; i += 1) {
    await new Promise((r) => setTimeout(r, POLL_EVERY_MS));
    if (!S.P || S.P.token !== token || p.pollSeq !== seq) return;
    const prev = cur;
    const next = await pollSources(p.req, prev).catch(() => prev);
    if (!S.P || S.P.token !== token || p.pollSeq !== seq) return;
    if (next !== cur) {
      cur = next;
      p.views = next.views;
      p.pending = next.pending;
      p.ranked = [...next.views];
      syncNative();
      offerLangUpgrade(p);
    }
  }
}

export function nativeOptions() {
  const p = openSession();
  const mem = activeLangPrefs().useMemory === false ? {} : getMemory(p.req.key);
  const nx = nextRef();
  const info = nx && (p.episodes.get(nx.season) || []).find((e) => e.episode === nx.episode);
  return {
    title: headingFor(p)[0],
    subtitle: headingFor(p)[1],
    durationSec: p.probeTracks.durationSec || 0,
    networkCachingMs: vlcNetworkCachingMs(getBufferLevel()),
    preferredAudioLang: audioPreference()[0] || '',
    preferredSubLang: mem.sub || wantedSubLang(activeLangPrefs()) || '',
    subMode: mem.sub ? 'always' : effectiveSubMode(),
    skipSegments: toNativeSegments(p.segments),
    ...nativeLists(),
    who: whoOffered(p),
    nextEpisode: nx ? { title: 'S' + nx.season + ':É' + nx.episode + (info && info.name ? ' « ' + info.name + ' »' : ''), still: (info && info.still) || '', note: p.lateNote || '' } : null,
  };
}

export function syncNative(): void {
  const p = S.P;
  if (!p || !p.engine || p.engine.kind !== 'native') return;
  const o = nativeOptions();
  (p.engine as NativeEngine).update({ skipSegments: o.skipSegments, nextEpisode: o.nextEpisode, title: o.title, subtitle: o.subtitle, sources: o.sources, episodes: o.episodes });
}
