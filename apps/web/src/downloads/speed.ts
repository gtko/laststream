import { t } from '../i18n';

const RATE_WINDOW_MS = 10_000;
export const GRAPH_POINTS = 60;

interface Sample { t: number; bytes: number }

const staleHead = (list: readonly Sample[], now: number): boolean => list.length > 2 && now - (list[1]?.t ?? now) >= RATE_WINDOW_MS;

export class SpeedMeter {
  private readonly samples = new Map<string, Sample[]>();
  readonly history: number[] = [];

  sample(active: ReadonlyMap<string, number>, now: number): void {
    for (const id of [...this.samples.keys()]) if (!active.has(id)) this.samples.delete(id);
    let rate = 0;
    for (const [id, bytes] of active) {
      const list = this.samples.get(id) ?? [];
      const last = list[list.length - 1];
      if (last && bytes < last.bytes) list.length = 0;
      list.push({ t: now, bytes });
      while (staleHead(list, now)) list.shift();
      this.samples.set(id, list);
      rate += this.rate(id) ?? 0;
    }
    this.history.push(rate);
    while (this.history.length > GRAPH_POINTS) this.history.shift();
  }

  rate(id: string): number | null {
    const list = this.samples.get(id);
    const first = list?.[0];
    const last = list?.[list.length - 1];
    if (!first || !last || last.t <= first.t) return null;
    return Math.max(0, ((last.bytes - first.bytes) * 1000) / (last.t - first.t));
  }

  current(): number {
    return this.history[this.history.length - 1] ?? 0;
  }

  peak(): number {
    return this.history.reduce((m, v) => Math.max(m, v), 0);
  }

  reset(): void {
    this.samples.clear();
    this.history.length = 0;
  }
}

const SPEED_UNITS = ['o/s', t('Ko/s'), t('Mo/s'), t('Go/s')];

export function formatSpeed(bytesPerSecond: number): string {
  if (!Number.isFinite(bytesPerSecond) || bytesPerSecond <= 0) return '0 o/s';
  let value = bytesPerSecond;
  let unit = 0;
  while (value >= 1024 && unit < SPEED_UNITS.length - 1) {
    value /= 1024;
    unit += 1;
  }
  const text = unit === 0 || value >= 100 ? String(Math.round(value)) : (Math.round(value * 10) / 10).toFixed(1).replace(/\.0$/, '').replace('.', ',');
  return `${text} ${SPEED_UNITS[unit]}`;
}

export function etaSeconds(bytesDone: number, bytesTotal: number | undefined, rate: number | null): number | null {
  if (!bytesTotal || bytesTotal <= 0 || rate === null || rate <= 0) return null;
  const left = Math.max(0, bytesTotal - bytesDone);
  return Math.ceil(left / rate);
}

export function formatDuration(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  if (s >= 99 * 3600) return t('plus de 99 h');
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  if (h > 0) return m > 0 ? `${h} h ${m} min` : `${h} h`;
  if (m > 0) return m >= 10 || sec === 0 ? `${m} min` : `${m} min ${sec} s`;
  return `${sec} s`;
}

export function graphPaths(history: readonly number[], width: number, height: number, floor = 1024 * 1024): { line: string; area: string; max: number } {
  const max = Math.max(floor, ...history);
  const n = GRAPH_POINTS;
  const step = width / (n - 1);
  const offset = n - history.length;
  const pts = history.map((v, i) => {
    const x = (offset + i) * step;
    const y = height - (Math.max(0, v) / max) * (height - 2);
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  });
  if (!pts.length) return { line: '', area: '', max };
  const line = 'M' + pts.join(' L');
  const firstX = (offset * step).toFixed(1);
  const area = `${line} L${width.toFixed(1)},${height} L${firstX},${height} Z`;
  return { line, area, max };
}
