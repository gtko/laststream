export type DataKind =
  | 'progress'
  | 'continue'
  | 'library'
  | 'later'
  | 'watched'
  | 'profile'
  | 'remote'
  | 'player';

export interface DataEvent {
  kind: DataKind;
  key?: string;
}

type Listener = (e: DataEvent) => void;
const listeners = new Set<Listener>();

export function onDataEvent(fn: Listener): () => void {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}

export function emitDataEvent(e: DataEvent): void {
  listeners.forEach((fn) => {
    try {
      fn(e);
    } catch (err) {
      console.error('[laststream] abonné aux données :', err);
    }
  });
}
