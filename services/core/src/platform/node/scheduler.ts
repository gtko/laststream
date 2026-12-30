import type { Scheduler } from '../types.js';

export const nodeScheduler: Scheduler = {
  after(delayMs, task) {
    const timer = setTimeout(() => void Promise.resolve(task()).catch(() => undefined), delayMs);
    timer.unref();
    return () => clearTimeout(timer);
  },
  every(intervalMs, task) {
    const timer = setInterval(() => void Promise.resolve(task()).catch(() => undefined), intervalMs);
    timer.unref();
    return () => clearInterval(timer);
  },
  background(work) {
    void work.catch(() => undefined);
  },
};
