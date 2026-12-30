import { val as v } from './num';

export function autoLevels(px: Uint8ClampedArray): void {
  const hist = new Uint32Array(256);
  let n = 0;
  for (let i = 0; i < px.length; i += 16) {
    const k = (v(px, i) * 77 + v(px, i + 1) * 150 + v(px, i + 2) * 29) >> 8;
    hist[k] = v(hist, k) + 1;
    n++;
  }
  if (!n) return;
  let lo = 0;
  let hi = 255;
  for (let acc = 0; lo < 255; lo++) { acc += v(hist, lo); if (acc > n * 0.01) break; }
  for (let acc = 0; hi > 0; hi--) { acc += v(hist, hi); if (acc > n * 0.01) break; }
  if (hi - lo < 10) return;
  let mean = 0;
  hist.forEach((count, level) => { mean += level * count; });
  mean /= n;
  const mid = Math.min(Math.max((mean - lo) / (hi - lo), 0.05), 0.95);
  const gamma = Math.log(0.45) / Math.log(mid);
  const lut = new Uint8Array(256);
  for (let v = 0; v < 256; v++) {
    const t = Math.min(Math.max((v - lo) / (hi - lo), 0), 1);
    lut[v] = Math.round(255 * Math.pow(t, gamma));
  }
  for (let i = 0; i < px.length; i += 4) {
    px[i] = v(lut, v(px, i));
    px[i + 1] = v(lut, v(px, i + 1));
    px[i + 2] = v(lut, v(px, i + 2));
  }
}
