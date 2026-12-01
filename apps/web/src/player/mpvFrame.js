/*
 * Copie de l'image affichée par mpv (« Qui est à l'écran ? », LAST-1692) : `{ width, height, data }`, RGBA en base64,
 * réduite par la coque à `maxWidth` au plus. Rien n'est gardé côté coque. Refusée si mpv n'a pas d'image ou ne répond pas.
 * Hors de engines.js pour rester dans le code chargé avec le lecteur, pas au démarrage.
 */
const pending = new WeakMap();

export function grabMpvFrame(engine, maxWidth = 1280, timeoutMs = 5000) {
  let st = pending.get(engine);
  if (!st) {
    st = { seq: 0, requests: new Map() };
    pending.set(engine, st);
    const { requests } = st;
    engine.ipc.on('mpv-frame', (a) => {
      const r = a && requests.get(a.id);
      if (!r) return;
      requests.delete(a.id);
      clearTimeout(r.timer);
      if (a.error || !a.data || !a.width || !a.height) r.reject(new Error('frame-unavailable'));
      else r.resolve({ width: a.width, height: a.height, data: a.data });
    });
  }
  const id = ++st.seq;
  const { requests } = st;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { requests.delete(id); reject(new Error('frame-timeout')); }, timeoutMs);
    requests.set(id, { resolve, reject, timer });
    engine.ipc.send('mpv-frame', { id, maxWidth });
  });
}
