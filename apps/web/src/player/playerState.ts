export interface PlayerState { open: boolean; mini: boolean }

let state: PlayerState = { open: false, mini: false };
const listeners = new Set<(s: PlayerState) => void>();

export const get = (): PlayerState => ({ ...state });

export function set(patch: Partial<PlayerState>): void {
  const next = { ...state, ...patch };
  if (next.open === state.open && next.mini === state.mini) return;
  state = next;
  const snap = get();
  listeners.forEach((fn) => { try { fn(snap); } catch (_) {} });
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('lsplayer:state', { detail: snap }));
}

export function onChange(fn: (s: PlayerState) => void): () => void {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}

export const isFull = (): boolean => state.open && !state.mini;
export const trailersAllowed = (): boolean => !isFull();
export const fullTrailerAllowed = (): boolean => !state.open;
