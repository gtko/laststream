import type { LangPrefs } from '../data/langPrefs';
import { pickTracks, secondaryFor, type TrackContext, type TrackPick } from './langPolicy';
import type { AudioTrack, SubtitleTrack } from './tracks';

export interface TrackSink {
  setAudio(id: string): void;
  setSub(id: string | null): void;
  setSecondary(id: string | null): void;
}

interface TrackInput {
  audio: readonly AudioTrack[];
  subs: readonly SubtitleTrack[];
  prefs: LangPrefs;
  ctx: TrackContext;
  sink: TrackSink;
}

export class TrackApplier {
  done = false;
  manual = false;
  private subApplied = false;
  private subId: string | null = null;
  private secondaryApplied = false;
  private wantedSecondary = false;
  private subFallback = false;
  private audioPending = false;
  pick: TrackPick | null = null;

  reset(): void {
    this.done = false;
    this.manual = false;
    this.subApplied = false;
    this.subId = null;
    this.secondaryApplied = false;
    this.wantedSecondary = false;
    this.subFallback = false;
    this.audioPending = false;
    this.pick = null;
  }

  markManual(): void {
    this.manual = true;
  }

  manualSub(firstId: string | null, hasSecond: boolean, learn: boolean): void {
    this.manual = true;
    this.subApplied = firstId !== null;
    this.subId = firstId;
    this.subFallback = false;
    this.secondaryApplied = hasSecond;
    this.wantedSecondary = learn && firstId !== null && !hasSecond;
  }

  manualSecondary(): void {
    this.secondaryApplied = true;
    this.wantedSecondary = false;
  }

  apply(audio: readonly AudioTrack[], subs: readonly SubtitleTrack[], prefs: LangPrefs, ctx: TrackContext, sink: TrackSink, force = false): TrackPick | null {
    if (this.done || this.manual) return null;
    if (!audio.length && !subs.length && !force) return null;
    this.done = true;
    const pick = pickTracks(audio, subs, prefs, ctx);
    this.pick = pick;
    const current = audio.find((t) => t.selected);
    if (pick.audioId !== null && !(current && current.id === pick.audioId)) sink.setAudio(pick.audioId);
    if (pick.subId !== null) { sink.setSub(pick.subId); this.subApplied = true; this.subId = pick.subId; }
    if (pick.secondarySubId !== null) { sink.setSecondary(pick.secondarySubId); this.secondaryApplied = true; }
    this.wantedSecondary = prefs.learn && pick.secondarySubId === null;
    this.subFallback = pick.subId !== null && pick.learnSubMissing;
    this.audioPending = !audio.length;
    return pick;
  }

  late(audio: readonly AudioTrack[], subs: readonly SubtitleTrack[], prefs: LangPrefs, ctx: TrackContext, sink: TrackSink): TrackPick | null {
    if (!this.done) return null;
    if (this.audioPending && audio.length) return this.lateAudio({ audio, subs, prefs, ctx, sink });
    const needSub = !this.manual && (!this.subApplied || this.subFallback);
    const needSecond = this.wantedSecondary && !this.secondaryApplied;
    if (!needSub && !needSecond) return null;
    const playing = audio.filter((t) => t.selected);
    const pick = pickTracks(playing.length ? playing : audio, subs, prefs, ctx);
    let changed = false;
    if (needSub && !this.subApplied && pick.subId !== null) { sink.setSub(pick.subId); this.subApplied = true; this.subId = pick.subId; changed = true; }
    if (needSub && this.subFallback && !pick.learnSubMissing && pick.subId !== null && pick.subId !== this.subId) {
      sink.setSub(pick.subId);
      this.subId = pick.subId;
      this.subFallback = false;
      changed = true;
    }
    if (this.wantedSecondary && !this.secondaryApplied && this.subId !== null) {
      const second = secondaryFor(subs, prefs, this.subId, ctx.canSecondary);
      if (second !== null) { sink.setSecondary(second); this.secondaryApplied = true; changed = true; }
    }
    if (!changed) return null;
    this.pick = pick;
    return this.manual ? null : pick;
  }

  private lateAudio(input: TrackInput): TrackPick | null {
    const { audio, subs, prefs, ctx, sink } = input;
    this.audioPending = false;
    if (this.manual) return null;
    const pick = pickTracks(audio, subs, prefs, ctx);
    const current = audio.find((t) => t.selected);
    if (pick.audioId !== null && !(current && current.id === pick.audioId)) sink.setAudio(pick.audioId);
    if (pick.subId !== this.subId) { sink.setSub(pick.subId); this.subId = pick.subId; }
    this.subApplied = pick.subId !== null;
    if (pick.secondarySubId !== null && !this.secondaryApplied) { sink.setSecondary(pick.secondarySubId); this.secondaryApplied = true; }
    this.wantedSecondary = prefs.learn && !this.secondaryApplied;
    this.subFallback = pick.subId !== null && pick.learnSubMissing;
    this.pick = pick;
    return pick;
  }
}
