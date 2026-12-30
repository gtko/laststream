const GESTURE_START_PX = 14;

export type GestureKind = 'brightness' | 'volume';
export interface GestureHooks {
  available(): boolean;
  brightness(): boolean;
  get(kind: GestureKind): Promise<number | null> | number | null;
  set(kind: GestureKind, v: number): void;
  show(kind: GestureKind, v: number): void;
  end(kind: GestureKind): void;
}
interface Gesture { id: number; x: number; y: number; h: number; kind: GestureKind; start: number | null; active: boolean }

export function gestureKind(fx: number, brightness: boolean): GestureKind {
  return fx < 0.5 && brightness ? 'brightness' : 'volume';
}

export function levelAfter(start: number, dy: number, height: number): number {
  const v = start - dy / Math.max(120, height * 0.75);
  return Math.min(1, Math.max(0, v));
}

export function isVertical(dx: number, dy: number): boolean {
  return Math.abs(dy) >= GESTURE_START_PX && Math.abs(dy) > Math.abs(dx) * 1.5;
}

export function bindGestures(root: HTMLElement, isTarget: (el: Element) => boolean, hooks: GestureHooks): { justGestured(): boolean } {
  let g: Gesture | null = null;
  let lastGesture = 0;
  root.addEventListener('pointerdown', (e) => {
    if (e.pointerType !== 'touch' || !e.isPrimary || !(e.target instanceof Element) || !isTarget(e.target) || !hooks.available()) { g = null; return; }
    const r = root.getBoundingClientRect();
    const kind = gestureKind((e.clientX - r.left) / Math.max(1, r.width), hooks.brightness());
    const cur: Gesture = { id: e.pointerId, x: e.clientX, y: e.clientY, h: r.height, kind, start: null, active: false };
    g = cur;
    Promise.resolve(hooks.get(kind)).then((v) => { if (typeof v === 'number' && Number.isFinite(v)) cur.start = v; }, () => undefined);
  });
  root.addEventListener('pointermove', (e) => {
    if (!g || e.pointerId !== g.id) return;
    if (!g.active) {
      const dx = e.clientX - g.x;
      const dy = e.clientY - g.y;
      if (!isVertical(dx, dy)) { if (Math.abs(dx) > GESTURE_START_PX * 2) g = null; return; }
      if (g.start === null) return;
      g.active = true;
      g.y = e.clientY;
    }
    const v = levelAfter(g.start as number, e.clientY - g.y, g.h);
    hooks.set(g.kind, v);
    hooks.show(g.kind, v);
  });
  const end = (e: PointerEvent): void => {
    if (!g || e.pointerId !== g.id) return;
    if (g.active) { lastGesture = Date.now(); hooks.end(g.kind); }
    g = null;
  };
  root.addEventListener('pointerup', end);
  root.addEventListener('pointercancel', end);
  return {
    justGestured: () => Date.now() - lastGesture < 400,
  };
}
