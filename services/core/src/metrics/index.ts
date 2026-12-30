import type { CacheEvent, CacheProvider } from '../cache/ttl-cache.js';
import { setCacheListener } from '../cache/ttl-cache.js';
import { platform } from '../platform/index.js';
import { type MetricsSink, type MetricsService, type OutboundOutcome, noopSink } from './core.js';
import { isProvider, type ProviderEvent, type ProviderName } from './providers.js';

export * from './core.js';

export function metricsService(): MetricsService | undefined {
  try {
    return platform().metrics;
  } catch {
    return undefined;
  }
}

export function metrics(): MetricsSink {
  return metricsService()?.sink ?? noopSink;
}

export function recordProviderEvent(provider: ProviderName, event: ProviderEvent): void {
  metrics().provider(provider, event);
}

export function recordOutbound(provider: ProviderName, outcome: OutboundOutcome, ms: number): void {
  try {
    metrics().outbound(provider, outcome, ms);
  } catch {
  }
}

export function recordMetaEvent(event: 'r2hit' | 'r2miss' | '304', provider: ProviderName): void {
  recordProviderEvent(provider, event);
}

const CACHE_EVENT: Readonly<Record<CacheEvent, ProviderEvent>> = {
  miss: 'call',
  l1hit: 'l1hit',
  l2hit: 'l2hit',
  stale: 'stale',
  coalesced: 'coalesced',
};

export function recordCacheEvent(event: CacheEvent, provider: CacheProvider | undefined): void {
  if (!isProvider(provider)) return;
  recordProviderEvent(provider, CACHE_EVENT[event]);
}

export function installCacheCounters(): void {
  setCacheListener(recordCacheEvent);
}
