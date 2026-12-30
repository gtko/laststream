export const SLICE_SECONDS = 30;
export const MAX_SLICES = 480;

export function sliceCount(duration: number | undefined): number {
  if (duration === undefined || !(duration > 0)) return MAX_SLICES;
  return Math.min(MAX_SLICES, Math.floor(duration / SLICE_SECONDS) + 1);
}

export function sliceTime(index: number, duration?: number): number {
  const t = index === 0 ? 2 : index * SLICE_SECONDS;
  return duration !== undefined && duration > 3 ? Math.min(t, duration - 1) : t;
}

export function generationOrder(center: number, count: number): number[] {
  const order: number[] = [];
  if (count <= 0) return order;
  const c = Math.min(Math.max(0, Math.trunc(center)), count - 1);
  order.push(c);
  for (let d = 1; order.length < count; d += 1) {
    if (c + d < count) order.push(c + d);
    if (c - d >= 0) order.push(c - d);
  }
  return order;
}

export function ffmpegArgs(inputUrl: string, seconds: number): string[] {
  return [
    '-hide_banner', '-loglevel', 'error', '-nostdin',
    '-protocol_whitelist', 'http,https,tcp,tls',
    '-ss', String(seconds),
    '-i', inputUrl,
    '-frames:v', '1', '-an', '-sn', '-dn',
    '-vf', 'scale=160:-2',
    '-c:v', 'libwebp', '-quality', '50',
    '-f', 'webp', '-',
  ];
}
