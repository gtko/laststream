import { AsyncLocalStorage } from 'node:async_hooks';
import type { ExecutionContext } from '@cloudflare/workers-types';
import type { Scheduler } from '../types.js';

const requestContext = new AsyncLocalStorage<ExecutionContext>();

export function runInRequest<T>(ctx: ExecutionContext, work: () => T): T {
  return requestContext.run(ctx, work);
}

export const workersScheduler: Scheduler = {
  after(delayMs, task) {
    const timer = setTimeout(() => void Promise.resolve(task()).catch(() => undefined), delayMs);
    return () => clearTimeout(timer);
  },
  every(intervalMs, task) {
    const timer = setInterval(() => void Promise.resolve(task()).catch(() => undefined), intervalMs);
    return () => clearInterval(timer);
  },
  background(work) {
    const settled = work.catch(() => undefined);
    const ctx = requestContext.getStore();
    if (ctx !== undefined) ctx.waitUntil(settled);
  },
};
