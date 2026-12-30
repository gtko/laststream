export const FRAME_FALLBACK_MS = 10000;
const RETRY_MS = 1000;
const FRAME_PROOF_S = 1;

export const playbackMoved = (from: number, pos: number, stalled: boolean): boolean => pos - from >= FRAME_PROOF_S && !stalled;

export function watchFrameProof(moved: () => boolean, done: () => boolean, onProof: () => void): () => void {
  let timer: ReturnType<typeof setTimeout> | null = null;
  const arm = (ms: number) => {
    timer = setTimeout(() => {
      timer = null;
      if (done()) return;
      if (moved()) onProof(); else arm(RETRY_MS);
    }, ms);
  };
  arm(FRAME_FALLBACK_MS);
  return () => { if (timer) clearTimeout(timer); timer = null; };
}
