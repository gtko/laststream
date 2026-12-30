export type Phase = 'loading' | 'ready';

export type PhaseEvent = 'open' | 'media';

export function nextPhase(cur: Phase, ev: PhaseEvent): Phase {
  if (ev === 'open') return 'loading';
  return cur === 'loading' ? 'ready' : cur;
}

export interface MediaSnapshot {
  duration: number;
  buffering: boolean;
  paused?: boolean;
  waitingFrame?: boolean;
}

export function shouldBeReady(st: MediaSnapshot): boolean {
  return st.duration > 0 && !st.buffering && !st.waitingFrame;
}

export interface LoadingGate {
  phase: Phase;
  reloading: boolean;
  resumePrompt: boolean;
  panelOpen: boolean;
  failing: boolean;
}

export function canLeaveLoading(g: LoadingGate, st: MediaSnapshot): boolean {
  return g.phase === 'loading' && !g.reloading && !g.resumePrompt && !g.panelOpen && !g.failing && shouldBeReady(st);
}

export interface Chrome {
  controls: boolean;
  centerButtons: boolean;
  spinner: 'card' | 'small' | 'none';
}

export function chromeFor(phase: Phase, st: MediaSnapshot): Chrome {
  if (phase === 'loading') return { controls: false, centerButtons: false, spinner: 'card' };
  if (st.buffering) return { controls: true, centerButtons: false, spinner: 'small' };
  return { controls: true, centerButtons: true, spinner: 'none' };
}
