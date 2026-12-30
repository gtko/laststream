import type { LangPrefs } from '../data/langPrefs';
import { learnNotice, secondaryFor, SECONDARY_EMPTY_MSG, SECONDARY_LOAD_FAIL_MSG, SECONDARY_OFF_MSG, SECONDARY_UNSUPPORTED_MSG, type TrackPick } from './langPolicy';
import { normalizeLang, type AudioTrack, type SubtitleTrack } from './tracks';

export interface LearnAnnounceOpts {
  engineKind?: string;
  audioUnknown: boolean;
  subsOff: boolean;
  extSettled: boolean;
  probeAudio?: readonly AudioTrack[];
  directNotified?: boolean;
}

export interface LearnAnnouncement { wait: boolean; msg: string; offerTranscode: boolean }

export function learnAnnouncement(pick: TrackPick, prefs: LangPrefs, opts: LearnAnnounceOpts): LearnAnnouncement {
  if (!prefs.learn) return { wait: false, msg: '', offerTranscode: false };
  if (!opts.extSettled) return { wait: true, msg: '', offerTranscode: false };
  let adjusted = opts.audioUnknown ? { ...pick, learnAudioMissing: false } : pick;
  let audioUnknown = opts.audioUnknown;
  if (audioUnknown) {
    const probe = opts.probeAudio ?? [];
    if (probe.length) {
      const idx = probe.findIndex((t) => t.lang === normalizeLang(prefs.learnLang));
      const allLabeled = probe.every((t) => !!t.lang);
      const firstLang = probe[0]?.lang;
      if (idx < 0 && allLabeled && firstLang) adjusted = { ...pick, learnAudioMissing: true, audioLang: firstLang };
      audioUnknown = idx > 0 || (idx < 0 && !allLabeled);
    } else if (opts.directNotified) {
      audioUnknown = false;
    }
  }
  return { wait: false, msg: learnNotice(adjusted, prefs, { engineKind: opts.engineKind, audioUnknown, subsOff: opts.subsOff }), offerTranscode: audioUnknown };
}

export function manualSubPlan(subTracks: readonly SubtitleTrack[], prefs: LangPrefs, firstId: string | null, canSecondary: ((t: SubtitleTrack) => boolean) | undefined, hadSecond: boolean): { secondaryId: string | null; toast: string } {
  const secondaryId = prefs.learn ? secondaryFor(subTracks, prefs, firstId, canSecondary) : null;
  return { secondaryId, toast: prefs.learn && hadSecond && secondaryId === null ? SECONDARY_OFF_MSG : '' };
}

export type SecondaryFailure = 'unsupported' | 'empty' | 'load';

export function secondaryFailureMsg(f: SecondaryFailure): string {
  return f === 'unsupported' ? SECONDARY_UNSUPPORTED_MSG : f === 'empty' ? SECONDARY_EMPTY_MSG : SECONDARY_LOAD_FAIL_MSG;
}
