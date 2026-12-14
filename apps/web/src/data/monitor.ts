/* Messages d'alerte vers la supervision (Sentry) : mise à jour bloquée, téléchargement en échec…
 * Le client Sentry est chargé après le démarrage (observability/sentry.ts) : les messages d'avant sont gardés (20 au plus) puis
 * transmis à son arrivée. Sans supervision (pas de DSN, développement, tests) : rien n'est gardé, rien ne part. */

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

const safe = (fn: Sink, message: string, context?: MonitorContext) => { try { fn(message, context); } catch { /* sans supervision */ } };

/** La supervision arrivera : les messages sont gardés en attendant. */
export function armMonitor(): void { armed = true; }

/** Client prêt : il reçoit les messages gardés puis tous les suivants. */
export function setMonitorSink(fn: Sink): void {
  sink = fn;
  for (const [m, c] of pending) safe(fn, m, c);
  pending = [];
}

export function reportMessage(message: string, context?: MonitorContext): void {
  if (sink) safe(sink, message, context);
  else if (armed && pending.length < PENDING_MAX) pending.push([message, context]);
}
