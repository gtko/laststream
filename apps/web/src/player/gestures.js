/*
 * Gestes tactiles du lecteur (LAST-1755) : glisser verticalement sur l'image règle le volume (moitié droite) ou la luminosité
 * (moitié gauche), comme les lecteurs mobiles. Les touches simples et doubles (±10 s, lecture / pause) restent dans ui.js ;
 * un geste reconnu annule le « clic » qui suit le lever du doigt.
 * Niveaux 0..1 lus et réglés par les crochets de la session (volume et luminosité du système sur Android, volume du lecteur ailleurs).
 */

/** Déplacement vertical (px) au-delà duquel le doigt règle un niveau au lieu de toucher. */
const GESTURE_START_PX = 14;

/** Moitié gauche : luminosité ; moitié droite : volume. `fx` : position horizontale du doigt, 0..1. */
export function gestureKind(fx, brightness) {
  return fx < 0.5 && brightness ? 'brightness' : 'volume';
}

/** Niveau après un glissement de `dy` px (vers le haut : négatif → plus fort) ; les trois quarts de la hauteur couvrent 0 à 1. */
export function levelAfter(start, dy, height) {
  const v = start - dy / Math.max(120, height * 0.75);
  return Math.min(1, Math.max(0, v));
}

/** Le doigt part-il pour un geste vertical ? Faux tant qu'il bouge peu ou surtout de côté. */
export function isVertical(dx, dy) {
  return Math.abs(dy) >= GESTURE_START_PX && Math.abs(dy) > Math.abs(dx) * 1.5;
}

/**
 * Branche les gestes sur `root`. `isTarget(el)` : zone de l'image (pas un bouton ni un panneau).
 * Crochets : `available()` (gestes actifs ?), `brightness()` (luminosité réglable ?), `get(kind)` → Promise<niveau|null>,
 * `set(kind, v)`, `show(kind, v)` (indicateur), `end()`.
 */
export function bindGestures(root, isTarget, hooks) {
  let g = null;
  let lastGesture = 0;
  root.addEventListener('pointerdown', (e) => {
    if (e.pointerType !== 'touch' || !e.isPrimary || !(e.target instanceof Element) || !isTarget(e.target) || !hooks.available()) { g = null; return; }
    const r = root.getBoundingClientRect();
    const kind = gestureKind((e.clientX - r.left) / Math.max(1, r.width), hooks.brightness());
    const cur = { id: e.pointerId, x: e.clientX, y: e.clientY, h: r.height, kind, start: null, active: false };
    g = cur;
    Promise.resolve(hooks.get(kind)).then((v) => { if (typeof v === 'number' && Number.isFinite(v)) cur.start = v; }, () => undefined);
  });
  root.addEventListener('pointermove', (e) => {
    if (!g || e.pointerId !== g.id) return;
    if (!g.active) {
      const dx = e.clientX - g.x;
      const dy = e.clientY - g.y;
      if (!isVertical(dx, dy)) { if (Math.abs(dx) > GESTURE_START_PX * 2) g = null; return; }
      if (g.start === null) return; // niveau pas encore lu : le geste démarre au prochain mouvement
      g.active = true;
      g.y = e.clientY; // le niveau part d'ici : pas de saut au démarrage
    }
    const v = levelAfter(g.start, e.clientY - g.y, g.h);
    hooks.set(g.kind, v);
    hooks.show(g.kind, v);
  });
  const end = (e) => {
    if (!g || e.pointerId !== g.id) return;
    if (g.active) { lastGesture = Date.now(); hooks.end(g.kind); }
    g = null;
  };
  root.addEventListener('pointerup', end);
  root.addEventListener('pointercancel', end);
  return {
    /** Le « clic » qui suit un geste n'est pas une touche (ni pause, ni ±10 s). */
    justGestured: () => Date.now() - lastGesture < 400,
  };
}
