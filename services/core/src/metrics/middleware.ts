import type { MiddlewareHandler } from 'hono';
import type { AppEnv } from '../http/app-env.js';
import { routeGroup, routeLabel, type MetricsService } from './core.js';

export function metricsMiddleware(service: () => MetricsService | undefined): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    const started = Date.now();
    try {
      await next();
    } finally {
      try {
        const svc = service();
        if (svc !== undefined) {
          const status = c.res?.status ?? 500;
          const path = c.req.path;
          const thirdParty = status >= 500 && c.get('thirdParty') !== undefined;
          svc.sink.request(routeGroup(path), status, Date.now() - started, thirdParty);
          if (status >= 500) svc.sink.error(routeLabel(path), status, c.get('failure') ?? `HTTP ${status}`, thirdParty);
          svc.flushIfDue?.();
        }
      } catch {
      }
    }
  };
}
