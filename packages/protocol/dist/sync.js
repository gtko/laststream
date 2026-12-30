export const DRIFT_IGNORE_SEC = 0.3;
export const DRIFT_SEEK_SEC = 2;
export function expectedPosition(state, now) {
    if (!state.playing)
        return state.pos;
    return Math.max(0, state.pos + Math.max(0, now - state.at) / 1000);
}
export function estimateOffset(t0, t1, serverTime) {
    return serverTime - (t0 + t1) / 2;
}
