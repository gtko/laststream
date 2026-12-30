import { SEEN_PROGRESS_RATIO } from '../data/seen';
import { pad2 } from '../data/format';
import { esc } from './util';

const MIN_PCT = 2;
const SEEN_PCT = Math.round(SEEN_PROGRESS_RATIO * 100);

export function fmtTimecode(sec: number) {
  const s = Math.floor(sec);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return (h ? h + ':' + pad2(m) : pad2(m)) + ':' + pad2(s % 60);
}

export function formatResume(timeSec: number, durationSec: number) {
  if (!Number.isFinite(timeSec) || !Number.isFinite(durationSec) || durationSec <= 0 || timeSec < 0) return null;
  const ratio = Math.min(1, timeSec / durationSec);
  const pct = Math.round(ratio * 100);
  if (pct < MIN_PCT || pct >= SEEN_PCT) return null;
  return { label: fmtTimecode(timeSec) + ' · ' + pct + ' %', ratio };
}

export function progressResume(progress: { position: number; duration: number } | null | undefined) {
  return progress ? formatResume(progress.position, progress.duration) : null;
}

export const resumePillHTML = (label: string) => '<span class="resume-pill" aria-hidden="true">' + esc(label) + '</span>';
