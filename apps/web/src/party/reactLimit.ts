const PARTY_REACT_GAP_MS = 1000;
let lastSent = Number.NEGATIVE_INFINITY;

export const partyReactLimit = {
  ready: (now: number = Date.now()): boolean => now - lastSent >= PARTY_REACT_GAP_MS,
  sent: (now: number = Date.now()): void => { lastSent = now; },
};
