export type MonitorContext = {
  level?: 'fatal' | 'error' | 'warning' | 'log' | 'info' | 'debug';
  tags?: Record<string, string>;
  extra?: Record<string, unknown>;
  fingerprint?: string[];
};
type Sink = (message: string, context?: MonitorContext) => unknown;

const PENDING_MAX = 20;
let armed = false;
let sink: Sink | null = null;
let pending: [string, MonitorContext | undefined][] = [];

const safe = (fn: Sink, message: string, context?: MonitorContext) => { try { fn(message, context); } catch {} };

export function armMonitor(): void { armed = true; }

export function setMonitorSink(fn: Sink): void {
  sink = fn;
  for (const [m, c] of pending) safe(fn, m, c);
  pending = [];
}

export function reportMessage(message: string, context?: MonitorContext): void {
  if (sink) safe(sink, message, context);
  else if (armed && pending.length < PENDING_MAX) pending.push([message, context]);
}
