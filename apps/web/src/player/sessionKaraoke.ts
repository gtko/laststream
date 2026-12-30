import { createRangeFetch, parseDebridUrl } from '../sources/debrid/http';
import { t as tr } from '../i18n';
import { activeCue, parseSubtitles } from './subs';
import { nativeFetch } from './native';
import { RATE_CHOICES, findSync, syncTrusted, videoTimeOfCue } from './subsync';
import { allSubtitleTracks, fetchTrackCues, saveSync, selectSubtitle } from './sessionTracks';
import { S, headingFor } from './sessionState';
import { getLangPrefs } from '../data/langPrefs';
import { getLocale } from '../i18n';
import type { Cue } from './subs';
import type { NativeEngine } from './engines.js';
import type { SubtitleTrack } from './tracks';
import type { PlayerEngine, PlayerSession, PlayerUI } from './sessionTypes';
import { unlockFeature } from '../data/features';

type KaraokeModule = typeof import('../karaoke/index');
type AudioReader = Awaited<ReturnType<KaraokeModule['openAudio']>>;
type SyncOutcome = NonNullable<Awaited<ReturnType<KaraokeModule['syncFromAudio']>>>;
type VoiceCache = Map<number, SyncOutcome['samples']>;
type RangeFetch = NonNullable<ReturnType<typeof createRangeFetch>>;
interface AudioUser { p: PlayerSession; reader: Promise<AudioReader> | null; abort: AbortController; lang?: string }
interface Current extends AudioUser {
  cues: Cue[];
  sync: 'running' | 'done';
  engine: ReturnType<KaraokeModule['createKaraoke']> | null;
  view: ReturnType<KaraokeModule['createKaraokeView']> | null;
  unbind: (() => void) | null;
  applied?: { offset: number; rate: number };
  checkedAt?: number;
  checking?: boolean;
  noRecheck?: boolean;
  usedModel?: boolean;
  slots?: ReturnType<KaraokeModule['speakerSlots']>;
}
interface NativeState extends AudioUser { engine: NativeEngine; url: string; ctl: ReturnType<KaraokeModule['createNativeKaraoke']> | null; speakers: boolean; style: string }
interface NativeTrack { selected?: boolean; url?: string; lang?: string }
type NativeKaraokeEngine = NativeEngine & { subs?: NativeTrack[] };
type LinkedTrack = NativeTrack & { url: string };

const ui = (): PlayerUI => S.ui as PlayerUI;
const eng = (p: PlayerSession): PlayerEngine => p.engine as PlayerEngine;
const km = (): KaraokeModule => mod as KaraokeModule;

let mod: KaraokeModule | null = null;
let loading = false;
let rangeHttp: RangeFetch | null = null;
let cur: Current | null = null;
let nat: NativeState | null = null;
const syncedUrls = new Set<string>();
let voice: { url: string; energy: VoiceCache; model: VoiceCache } = { url: '', energy: new Map(), model: new Map() };
const triedVersions = new Map<string, Set<string>>();
let switched: { media: string; prevId: string; label: string } | null = null;
const RECHECK_EVERY = 600;
const RECHECK_MAX_BYTES_PER_S = 3e6;
const boundEngines = new WeakSet<NativeEngine>();

const debridRange = (url: string): RangeFetch | null => (parseDebridUrl(url) ? (rangeHttp = rangeHttp || createRangeFetch()) : null);

function meteredNetwork(): boolean {
  const c = (navigator as Navigator & { connection?: { saveData?: boolean; type?: string } }).connection;
  return !!c && (c.saveData === true || c.type === 'cellular');
}

function playedUrl(p: PlayerSession): string {
  const url = p.mediaUrl || '';
  const stream = p.view && p.view.stream;
  if (/\.m3u8(\?|$)/i.test(url) && stream && typeof stream.url === 'string') return stream.url;
  return url;
}

function subTrack(p: PlayerSession): SubtitleTrack | null {
  return allSubtitleTracks().find((x) => x.id === p.subs.selectedId) || null;
}

function stop() {
  if (!cur) return;
  cur.abort.abort();
  if (cur.unbind) cur.unbind();
  if (mod) km().closeWordPopover();
  if (cur.engine) cur.engine.dispose();
  if (cur.view) cur.view.stop();
  const el = S.ui && ui().root && ui().root.querySelector('.lp-subs');
  if (el) el.classList.remove('is-karaoke');
  cur = null;
}

function voiceCache(p: PlayerSession, model: boolean): VoiceCache {
  const url = playedUrl(p);
  if (voice.url !== url) voice = { url, energy: new Map(), model: new Map() };
  return model ? voice.model : voice.energy;
}

const detector = (pcm: Float32Array): Promise<Float32Array> => km().speechInWorker(pcm, 16000);

async function modelReady(p: PlayerSession): Promise<boolean> {
  if (p.subs.style.karaoke !== 'off') return true;
  try { return await km().modelIsCached(); } catch (_) { return false; }
}

async function measureSync(c: Current, now: number, toVideo: (t: number) => number): Promise<(SyncOutcome & { model: boolean }) | null> {
  const p = c.p;
  const s = p.subs;
  const reader = await readerOf(c);
  const signal = c.abort.signal;
  const withModel = async () => {
    const m = await km().syncFromAudio(reader, s.cues, now, toVideo, { signal, cache: voiceCache(p, true), detector });
    return m && { ...m, model: true };
  };
  if (await modelReady(p)) {
    try { return await withModel(); } catch (_) {}
  }
  const out = await km().syncFromAudio(reader, s.cues, now, toVideo, { signal, cache: voiceCache(p, false) });
  if (out && !syncTrusted(out.result) && !meteredNetwork() && !signal.aborted) {
    try {
      const m = await withModel();
      if (m && m.result && (!out.result || syncTrusted(m.result))) return m;
    } catch (_) {}
  }
  return out && { ...out, model: false };
}

function triedFor(p: PlayerSession): Set<string> {
  const url = playedUrl(p);
  let set = triedVersions.get(url);
  if (!set) { set = new Set(); triedVersions.set(url, set); }
  return set;
}

async function betterVersion(c: Current, samples: SyncOutcome['samples']): Promise<{ t: SubtitleTrack; r: NonNullable<SyncOutcome['result']> } | null> {
  const p = c.p;
  const track = subTrack(p);
  if (!track || track.origin !== 'external' || !samples || !samples.length) return null;
  const tried = triedFor(p);
  tried.add(track.url as string);
  const alts = (p.subs.external || []).filter((t) => t.url && t.id !== track.id && t.lang === track.lang && !tried.has(t.url)).slice(0, 4);
  let best = null;
  for (const t of alts) {
    tried.add(t.url as string);
    try {
      const cues = await fetchTrackCues(t);
      if (cur !== c) return null;
      const r = cues.length ? findSync(samples, cues, { rates: km().SYNC_RATES, maxShift: 90 }) : null;
      if (syncTrusted(r) && (!best || r.score > best.r.score)) best = { t, r };
    } catch (_) {}
  }
  return best;
}

function announceSwitch(p: PlayerSession, extra: string): boolean {
  const sw = switched;
  switched = null;
  if (!sw || sw.media !== playedUrl(p)) return false;
  ui().toast(tr('Autre version des sous-titres choisie, calée sur les voix ({label}){extra}', { label: sw.label, extra }), 7000, {
    label: tr('Annuler'),
    run: () => { if (S.P === p) void selectSubtitle(sw.prevId, true); },
  });
  return true;
}

function readerOf(c: AudioUser): Promise<AudioReader> {
  if (!c.reader) {
    const url = playedUrl(c.p);
    c.reader = (async () => {
      if (!/^https?:/i.test(url) || meteredNetwork()) throw new Error('karaoke_no_audio');
      const fetchFn = debridRange(url) || ((u, init) => fetch(u, init));
      const t = c.lang ? null : subTrack(c.p);
      return km().openAudio(km().directFetchRange(url, fetchFn), c.lang || (t && t.lang) || '', c.abort.signal);
    })();
    c.reader.catch(() => undefined);
  }
  return c.reader;
}

async function autoSync(c: Current, now: number, force = false): Promise<'applied' | 'same' | 'unsure' | 'no-audio' | 'switched'> {
  const p = c.p;
  const s = p.subs;
  try {
    const out = await measureSync(c, now, (t) => videoTimeOfCue(t, s.offset + s.shift, s.rate));
    if (out) c.usedModel = out.model;
    const res = out && out.result;
    if (cur !== c && !force) return 'unsure';
    if (!syncTrusted(res)) {
      if (!force && out) {
        const track = subTrack(p);
        const alt = await betterVersion(c, out.samples);
        if (alt && cur === c && track) {
          switched = { media: playedUrl(p), prevId: track.id, label: alt.t.label };
          await selectSubtitle(alt.t.id, true);
          return 'switched';
        }
      }
      return 'unsure';
    }
    c.checkedAt = now;
    const offset = Math.round((res.offset - s.shift) * 10) / 10;
    if (Math.abs(offset - s.offset) < (force ? 0.1 : 0.3) && Math.abs(res.rate - s.rate) < 1e-4) {
      c.applied = { offset: s.offset, rate: s.rate };
      if (!force && (s.offset !== 0 || s.rate !== 1)) saveSync('auto2');
      announceSwitch(p, '');
      return 'same';
    }
    const before = { offset: s.offset, rate: s.rate, rateId: s.rateId };
    s.offset = offset;
    s.rate = res.rate;
    s.rateId = (RATE_CHOICES.find((r) => Math.abs(r.ratio - res.rate) < 1e-4) || RATE_CHOICES[0]).id;
    c.applied = { offset: s.offset, rate: s.rate };
    saveSync('auto2');
    const sign = offset > 0 ? '+' : '';
    const v = offset.toFixed(1).replace('.', ',');
    s.sync = { state: 'idle', message: tr('Calé automatiquement sur les voix : {sign}{v} s{v2}.', { sign, v, v2: res.rate !== 1 ? ' ' + tr('et vitesse corrigée') : '' }) };
    if (!announceSwitch(p, ' ' + sign + v + ' s')) {
      ui().toast(tr('Sous-titres recalés sur les voix ({sign}{v} s)', { sign, v }), 6000, {
        label: tr('Annuler'),
        run: () => { Object.assign(s, before); saveSync(); ui().refreshPanel(); },
      });
    }
    ui().refreshPanel();
    return 'applied';
  } catch (_) {
    return 'no-audio';
  }
}

async function recheck(c: Current, now: number): Promise<void> {
  const p = c.p;
  const s = p.subs;
  c.checking = true;
  try {
    const reader = await readerOf(c);
    if (reader.duration > 0 && reader.size / reader.duration > RECHECK_MAX_BYTES_PER_S) { c.noRecheck = true; return; }
    const cur0 = s.offset + s.shift;
    const model = c.usedModel === true;
    const res = await km().recheckFromAudio(reader, s.cues, now, cur0, s.rate, { signal: c.abort.signal, cache: voiceCache(p, model), detector: model ? detector : undefined });
    if (cur !== c || !c.applied || s.offset !== c.applied.offset || s.rate !== c.applied.rate) return;
    if (!syncTrusted(res) || Math.abs(res.offset - cur0) < 0.3) return;
    s.offset = Math.round((res.offset - s.shift) * 10) / 10;
    c.applied = { offset: s.offset, rate: s.rate };
    saveSync('auto2');
    const sign = s.offset > 0 ? '+' : '';
    ui().toast(tr('Sous-titres recalés sur les voix ({sign}{v} s)', { sign, v: s.offset.toFixed(1).replace('.', ',') }), 3500);
    ui().refreshPanel();
  } catch (_) {
    c.noRecheck = true;
  } finally {
    c.checking = false;
  }
}

export function recheckDue(checkedAt: number | undefined, now: number, every = RECHECK_EVERY): boolean {
  return typeof checkedAt === 'number' && now >= checkedAt + every;
}

export async function audioSyncNow(p: PlayerSession): Promise<string> {
  const s = p.subs;
  if (!s.cues.length || meteredNetwork()) return 'no-audio';
  if (!mod) mod = await import('../karaoke/index');
  const c: Current = cur && cur.p === p && cur.cues === s.cues ? cur : { p, cues: s.cues, reader: null, abort: new AbortController(), sync: 'done', engine: null, view: null, unbind: null };
  const r = await autoSync(c, eng(p).state().time, true);
  if (c !== cur && c.reader) c.reader.then((x) => x.close(), () => undefined);
  return r;
}

function speakerColors(c: Current, i: number): string[] | null {
  if (c.p.subs.style.speakers === 'off') return null;
  if (!c.slots) c.slots = km().speakerSlots(c.cues.map((x) => x.text));
  const sl = c.slots[i];
  return sl ? Array.from(sl, (k) => km().SPEAKER_COLORS[k]) : null;
}

function startKaraoke(c: Current): void {
  unlockFeature('karaoke');
  const p = c.p;
  const s = p.subs;
  const cues = c.cues;
  const engine = km().createKaraoke({
    cues,
    toVideo: (t) => videoTimeOfCue(t, s.offset + s.shift, s.rate),
    openAudio: () => readerOf(c),
    onChange: () => cur && cur.view && cur.view.wake(),
  });
  const view = km().createKaraokeView({
    line: () => {
      const el = ui().root.querySelector('.lp-subs');
      if (!el) return null;
      return el.querySelector('.lp-sub-top') || el.querySelector(':scope > span');
    },
    current: () => {
      const c2 = activeCue(cues, eng(p).state().time, s.offset + s.shift, s.rate);
      if (!c2) return null;
      const index = cues.indexOf(c2);
      const times = engine.times(index);
      return times ? { index, times, colors: speakerColors(c, index) } : null;
    },
    time: () => eng(p).state().time,
    playing: () => { const x = eng(p).state(); return !x.paused && !x.buffering; },
    style: () => s.style.karaoke,
  });
  c.engine = engine;
  c.view = view;
  c.unbind = bindWordTap(c);
}

const textOf = (el: Element | null | undefined): string => (el ? (el.textContent || '').replace(/\s+/g, ' ').trim() : '');

function bindWordTap(c: Current): (() => void) | null {
  const root = S.ui && ui().root;
  if (!root) return null;
  const onClick = (e: Event) => {
    const target = e.target as Element | null;
    const w = target && target.closest && target.closest('.lp-subs.is-karaoke .kw');
    if (!w) return;
    e.preventDefault();
    e.stopPropagation();
    const p = c.p;
    const s = p.subs;
    try { eng(p).pause(); } catch (_) {}
    const host = w.closest('.lp-subs');
    const line = w.closest('.lp-sub-top') || w.parentElement;
    const cue = activeCue(c.cues, eng(p).state().time, s.offset + s.shift, s.rate);
    const toVideo = (t: number) => videoTimeOfCue(t, s.offset + s.shift, s.rate);
    const start = cue ? toVideo(cue.start) : eng(p).state().time;
    const end = cue ? toVideo(cue.end) : start + 3;
    const track = subTrack(p);
    const lp = getLangPrefs();
    km().showWordPopover(root, w as HTMLElement, {
      word: w.textContent || '',
      lang: km().langKey(track && track.lang) || (lp.learn ? lp.learnLang : '') || 'en',
      ui: getLocale().slice(0, 2),
      sentence: textOf(line),
      sentenceTr: textOf(host && host.querySelector('.lp-sub-bot')),
      title: headingFor(p).filter(Boolean).join(' · '),
      mediaKey: (p.req && p.req.key) || '',
      time: start,
      clip: async () => {
        const reader = await readerOf(c);
        const a = Math.max(0, start - 0.3);
        const b = Math.min(a + 10, end + 0.4);
        const { data, rate } = await reader.read(a + reader.startTime, b + reader.startTime, c.abort.signal);
        return data.length ? km().toInt16(km().resample(data, rate)) : null;
      },
    });
  };
  root.addEventListener('click', onClick, true);
  return () => root.removeEventListener('click', onClick, true);
}

function stopNativeSync() {
  if (natSync) { natSync.abort.abort(); natSync = null; }
}

function stopNative() {
  if (!nat) return;
  nat.abort.abort();
  if (nat.ctl) nat.ctl.dispose();
  if (nat.reader) nat.reader.then((x) => x.close(), () => undefined);
  nat = null;
}

async function fetchText(url: string): Promise<string> {
  try {
    const r = await fetch(url);
    if (r.ok) return await r.text();
  } catch (_) {}
  const r = await nativeFetch(url, {}, 15000);
  return r.text();
}

function bindNative(e: NativeEngine): void {
  if (boundEngines.has(e)) return;
  boundEngines.add(e);
  e.on('karaokeWord', (d: { cue: number; word: number }) => { if (nat && nat.engine === e && nat.ctl) nat.ctl.word(d); });
  e.on('karaokeAdd', (d: { cue: number; word: number }) => { if (nat && nat.engine === e && nat.ctl) nat.ctl.add(d); });
}

let natSync: { url: string; abort: AbortController } | null = null;

function nativeSyncOnly(p: PlayerSession, e: NativeKaraokeEngine): void {
  const track = typeof e.setSubtitleDelay === 'function' ? (e.subs || []).find((x) => x.selected && x.url && /^https?:/i.test(x.url)) as LinkedTrack | undefined : null;
  if (natSync && (!track || natSync.url !== track.url)) { natSync.abort.abort(); natSync = null; }
  if (!track || natSync || syncedUrls.has(track.url) || meteredNetwork()) return;
  if (!mod) {
    if (!loading) {
      loading = true;
      import('../karaoke/index').then((m) => { mod = m; }).catch(() => undefined).finally(() => { loading = false; });
    }
    return;
  }
  syncedUrls.add(track.url);
  const n: AudioUser & { url: string } = { p, url: track.url as string, lang: track.lang || '', reader: null, abort: new AbortController() };
  natSync = n;
  void (async () => {
    try {
      const cues = parseSubtitles(await fetchText(track.url), track.url);
      if (natSync !== n || !cues.length) return;
      const reader = await readerOf(n);
      const opts = { signal: n.abort.signal, cache: voiceCache(p, true), detector };
      let out = null;
      if (await modelReady(p)) { try { out = await km().syncFromAudio(reader, cues, eng(p).state().time, (t) => t, opts); } catch (_) { out = null; } }
      if (!out) out = await km().syncFromAudio(reader, cues, eng(p).state().time, (t) => t, { signal: n.abort.signal, cache: voiceCache(p, false) });
      const res = out && out.result;
      if (natSync !== n || !syncTrusted(res) || Math.abs(res.rate - 1) > 1e-4) return;
      const delay = Math.round(res.offset * 10) / 10;
      e.setSubtitleDelay(delay * 1000);
      if (Math.abs(delay) >= 0.3) {
        const sign = delay > 0 ? '+' : '';
        ui().toast(tr('Sous-titres recalés sur les voix ({sign}{v} s)', { sign, v: delay.toFixed(1).replace('.', ',') }), 6000, {
          label: tr('Annuler'),
          run: () => e.setSubtitleDelay(0),
        });
      }
    } catch (_) {} finally {
      if (n.reader) n.reader.then((x) => x.close(), () => undefined);
      if (natSync === n) natSync = null;
    }
  })();
}

function nativeTick(p: PlayerSession, st: { time: number }): void {
  const e = p.engine as NativeKaraokeEngine;
  const track = p.subs.style.karaoke !== 'off' && typeof e.setKaraoke === 'function' ? (e.subs || []).find((x) => x.selected && x.url) as LinkedTrack | undefined : null;
  if (!track) { stopNative(); nativeSyncOnly(p, e); return; }
  stopNativeSync();
  const speakers = p.subs.style.speakers !== 'off';
  if (nat && (nat.p !== p || nat.engine !== e || nat.url !== track.url || nat.speakers !== speakers)) stopNative();
  if (!mod) {
    if (!loading) {
      loading = true;
      import('../karaoke/index').then((m) => { mod = m; }).catch(() => undefined).finally(() => { loading = false; });
    }
    return;
  }
  if (!nat) {
    bindNative(e);
    const n: NativeState = { p, engine: e, url: track.url as string, lang: track.lang || '', reader: null, abort: new AbortController(), ctl: null, speakers, style: p.subs.style.karaoke };
    n.ctl = km().createNativeKaraoke({
      url: track.url,
      lang: km().langKey(track.lang) || 'en',
      loadCues: () => fetchText(track.url).then((text) => parseSubtitles(text, track.url)),
      openAudio: () => readerOf(n),
      sync: !syncedUrls.has(track.url) && !meteredNetwork(),
      detector,
      send: (o) => e.setKaraoke(o),
      style: p.subs.style.karaoke,
      speakers,
      setDelay: (ms) => e.setSubtitleDelay(ms),
      wordInfo: (o) => e.karaokeWordInfo(o),
      ui: getLocale().slice(0, 2),
      title: headingFor(p).filter(Boolean).join(' · '),
      mediaKey: (p.req && p.req.key) || '',
    });
    syncedUrls.add(track.url);
    nat = n;
  }
  if (nat.style !== p.subs.style.karaoke) { nat.style = p.subs.style.karaoke; e.setKaraoke({ url: track.url, style: nat.style }); }
  (nat.ctl as NonNullable<NativeState['ctl']>).update(st.time);
}

export function karaokeTick(p: PlayerSession, st: { time: number; paused?: boolean }): void {
  if (eng(p).kind === 'native') { if (cur) stop(); nativeTick(p, st); return; }
  if (nat) stopNative();
  stopNativeSync();
  const s = p.subs;
  const kind = eng(p).kind;
  const usable = !s.native && s.cues.length > 0 && (kind === 'html' || kind === 'mpv' || kind === 'av');
  const wantKaraoke = usable && s.style.karaoke !== 'off';
  const track = usable ? subTrack(p) : null;
  const wantSync = usable && !s.syncSaved && !!track && track.origin === 'external';
  const keep = usable && !!cur && cur.p === p && cur.cues === s.cues && !!cur.applied;
  if (!wantKaraoke && !wantSync && !keep) { if (cur) stop(); return; }
  if (cur && (cur.p !== p || cur.cues !== s.cues)) stop();
  if (!mod) {
    if (!loading) {
      loading = true;
      import('../karaoke/index').then((m) => { mod = m; }).catch(() => undefined).finally(() => { loading = false; });
    }
    return;
  }
  if (!cur) {
    cur = { p, cues: s.cues, reader: null, abort: new AbortController(), sync: wantSync ? 'running' : 'done', engine: null, view: null, unbind: null };
    if (wantSync) {
      const c = cur;
      void autoSync(c, st.time).then((r) => {
        if (c !== cur || (r !== 'unsure' && r !== 'no-audio')) return;
        p.subs.sync = { state: 'idle', message: r === 'unsure'
          ? tr('Synchro automatique : pas assez nette sur ce passage. « Synchroniser automatiquement » réessaie sur une scène plus parlée.')
          : tr('Synchro automatique impossible : le son de ce fichier ne peut pas être lu à l\'avance.') };
        ui().refreshPanel();
      }).finally(() => { if (c === cur) c.sync = 'done'; });
    }
  }
  if (cur.sync !== 'done') return;
  if (cur.applied && !cur.checking && !cur.noRecheck && track && track.origin === 'external' && !st.paused && !meteredNetwork()) {
    if (st.time < (cur.checkedAt as number)) cur.checkedAt = st.time;
    else if (recheckDue(cur.checkedAt, st.time)) { cur.checkedAt = st.time; void recheck(cur, st.time); }
  }
  if (!wantKaraoke) {
    if (cur.engine) { cur.engine.dispose(); (cur.view as NonNullable<Current['view']>).stop(); if (cur.unbind) cur.unbind(); km().closeWordPopover(); cur.engine = null; cur.view = null; cur.unbind = null; }
    return;
  }
  if (!cur.engine) startKaraoke(cur);
  (cur.engine as NonNullable<Current['engine']>).update(st.time);
  (cur.view as NonNullable<Current['view']>).wake();
}

export function karaokeNudge() {
  if (cur && cur.view) cur.view.wake();
}

export function stopKaraoke() {
  stop();
  stopNative();
  stopNativeSync();
}
