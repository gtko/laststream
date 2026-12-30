export interface SubsLoadState {
  loading: boolean;
  loadedFor: number | null;
  loadSeq: number;
}

export function beginSubsLoad(s: SubsLoadState, viewIndex: number, force?: boolean): number | null {
  if (s.loading || (!force && s.loadedFor === viewIndex)) return null;
  s.loading = true;
  s.loadSeq += 1;
  return s.loadSeq;
}

export function isCurrentSubsLoad(s: SubsLoadState, seq: number): boolean {
  return s.loadSeq === seq;
}

export function endSubsLoad(s: SubsLoadState, seq: number): boolean {
  if (s.loadSeq !== seq) return false;
  s.loading = false;
  return true;
}

export function resetSubsLoad(s: SubsLoadState): void {
  s.loading = false;
  s.loadedFor = null;
  s.loadSeq += 1;
}
