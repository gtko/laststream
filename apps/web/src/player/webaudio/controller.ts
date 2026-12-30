import type { FileCodecs, SourceLike } from '../../party/compat';
import type { MediaCaps } from '../server';
import type { WebAudioFallback, VideoLike } from './engine';
import { DOLBY_HINT, NOTE_STALLED, isAc3Family, nativeAudioSilent, pickReadableAlternative, type AudioPlan } from './policy';

import { APP_DOWNLOAD_URL } from '../appDownload';
import { prepareWebAudio, type PrepareDeps, type PreparedAudio } from './prepare';
import { t } from '../../i18n';

type AudioMode = 'app' | 'unsupported' | 'cors' | 'error' | null;

export interface SoundNoteLink { label: string; href: string }

export const DOLBY_LINK: SoundNoteLink = { label: t('Télécharger l’app'), href: APP_DOWNLOAD_URL };

export interface WebAudioHost<V extends SourceLike = SourceLike> {
  video: VideoLike & { webkitAudioDecodedByteCount?: number };
  caps: Pick<MediaCaps, 'audioCodecs' | 'videoCodecs' | 'dolbyNative'>;
  attach(engine: WebAudioFallback): void;
  onChange(): void;
  toast(message: string, ms?: number, action?: { label: string; run: () => void }): void;
  alternatives(): readonly V[];
  currentIndex(): number | null;
  probeView(view: V, signal: AbortSignal): Promise<FileCodecs | null>;
  describe(view: V): string;
  play(view: V): void;
  autoSwitch?(): boolean;
  setMode(mode: AudioMode, note: string, link?: SoundNoteLink): void;
}

export interface WebAudioInput {
  url: string;
  nameCodec: string | null;
  stale: () => boolean;
}

export interface WebAudioHandle {
  readonly plan: AudioPlan;
  dispose(): void;
}

const SILENCE_AFTER_S = 2.5;
const WATCH_MS = 1000;

export async function startWebAudio<V extends SourceLike>(host: WebAudioHost<V>, input: WebAudioInput, deps: PrepareDeps = {}): Promise<WebAudioHandle> {
  let current: AudioPlan = { mode: 'none' };
  let prep: PreparedAudio | null = null;
  let watch: ReturnType<typeof setInterval> | null = null;
  let disposed = false;
  const stale = (): boolean => disposed || input.stale();
  const dispose = (): void => {
    disposed = true;
    if (watch) clearInterval(watch);
    watch = null;
    prep?.dispose();
    prep = null;
  };
  const handle: WebAudioHandle = { get plan() { return current; }, dispose };

  const propose = async (note: string): Promise<void> => {
    const alt = await pickReadableAlternative(host.alternatives(), host.currentIndex(), host.caps, { probe: host.probeView }).catch(() => null);
    if (stale() || !alt) return;
    if (host.autoSwitch?.()) {
      host.toast(t('{note} · Passage à une source avec du son : {view}', { note, view: host.describe(alt.view) }), 6000);
      host.play(alt.view);
      return;
    }
    host.toast(t('{note} · Source avec un son lisible : {view}', { note, view: host.describe(alt.view) }), 20_000, { label: t('Essayer'), run: () => host.play(alt.view) });
  };

  const dolbySource = (): boolean => isAc3Family(prep?.codec ?? input.nameCodec ?? '');
  const showNote = (mode: AudioMode, note: string): void => {
    if (dolbySource()) host.setMode(mode, note + ' · ' + DOLBY_HINT, DOLBY_LINK);
    else host.setMode(mode, note);
  };

  const apply = (plan: AudioPlan, engine: WebAudioFallback | null): void => {
    current = plan;
    if (plan.mode === 'app' && engine) {
      host.attach(engine);
      engine.start();
      host.setMode('app', '');
      host.toast(t('Son décodé par l’app'), 3500);
    } else if (plan.mode === 'unsupported' || plan.mode === 'cors' || plan.mode === 'stalled') {
      showNote(plan.mode === 'stalled' ? 'error' : plan.mode, plan.note);
      host.toast(plan.note, 9000);
      void propose(plan.note);
    } else {
      host.setMode(null, '');
    }
  };

  const created = await prepareWebAudio({
    video: host.video, url: input.url, caps: host.caps, web: true, hls: false, nameCodec: input.nameCodec,
    engineOptions: {
      onChange: () => host.onChange(),
      onError: () => {
        if (stale()) return;
        current = { mode: 'stalled', note: NOTE_STALLED };
        showNote('error', NOTE_STALLED);
        host.toast(NOTE_STALLED, 9000);
        void propose(NOTE_STALLED);
      },
    },
  }, deps);
  if (stale()) { created.dispose(); return handle; }
  prep = created;
  apply(created.plan, created.engine);

  if (created.plan.mode === 'native') {
    let playedFrom: number | null = null;
    watch = setInterval(() => {
      const v = host.video;
      if (stale()) return;
      if (v.paused || v.ended || v.seeking || v.muted || v.volume === 0) { playedFrom = null; return; }
      playedFrom ??= v.currentTime;
      if (!nativeAudioSilent(v.webkitAudioDecodedByteCount, v.currentTime - playedFrom, SILENCE_AFTER_S)) return;
      clearInterval(watch as ReturnType<typeof setInterval>);
      watch = null;
      void prep?.escalate().then((r) => { if (!stale()) apply(r.plan, r.engine); }).catch(() => undefined);
    }, WATCH_MS);
  }
  return handle;
}
