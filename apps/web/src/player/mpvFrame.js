/*
 * Copie de l'image affichée par mpv (« Qui est à l'écran ? », LAST-1692) : `{ width, height, rgba }` (pixels RGBA),
 * réduite par la coque à `maxWidth` au plus. Rien n'est gardé côté coque. Refusée si mpv n'a pas d'image ou ne répond pas.
 * La coque Windows envoie les pixels RGBA en base64 (`data`) ; l'application Android une image JPEG en base64 (`jpeg`, LAST-1755).
 * Hors de engines.js pour rester dans le code chargé avec le lecteur, pas au démarrage.
 */
const pending = new WeakMap();

// atob plutôt qu'un fetch de data: (la politique de contenu de la coque peut le refuser).
function bytesOf(b64) {
  const bin = atob(b64);
  const out = new Uint8ClampedArray(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** Pixels RGBA d'une image de la coque : RGBA brut (Windows) ou JPEG (Android), redessiné dans un canevas. */
async function decodeFrame(a) {
  if (a.data) return { width: a.width, height: a.height, rgba: bytesOf(a.data) };
  const bmp = await createImageBitmap(new Blob([bytesOf(a.jpeg)], { type: 'image/jpeg' }));
  const c = document.createElement('canvas');
  c.width = bmp.width;
  c.height = bmp.height;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(bmp, 0, 0);
  if (bmp.close) bmp.close();
  return { width: c.width, height: c.height, rgba: ctx.getImageData(0, 0, c.width, c.height).data };
}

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
      if (a.error || !(a.data || a.jpeg) || !a.width || !a.height) r.reject(new Error('frame-unavailable'));
      else decodeFrame(a).then(r.resolve, r.reject);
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
