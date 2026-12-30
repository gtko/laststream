import type { AppDeps } from '../deps.js';
import type { Scheduler } from '../platform/types.js';
import type { UserBackend } from './repo.js';
import type { TickOutcome } from './social-evenings-store.js';
import { emitSocialEvent, type SocialEvent } from './social-v2-events.js';

const EVENING_TICK_MS = 60_000;

export interface EveningFrame {
  pids: string[];
  event: SocialEvent;
}

export function reminderFrames(outcome: TickOutcome): EveningFrame[] {
  return outcome.effects.map((effect) => ({
    pids: effect.pids,
    event: {
      t: 'evening',
      event: { type: 'evening_reminder', eveningId: effect.event.eveningId, title: effect.event.title, startsAt: effect.event.startsAt, tz: effect.event.tz },
    },
  }));
}

export function startEveningTicker(deps: Pick<AppDeps, 'socialEvents'>, backend: UserBackend, scheduler: Scheduler): () => void {
  let running = false;
  return scheduler.every(EVENING_TICK_MS, async () => {
    if (running || backend.hasData?.() === false) return;
    running = true;
    try {
      const outcome = await backend.socialEvenings().tick(Date.now());
      for (const frame of reminderFrames(outcome)) emitSocialEvent(deps.socialEvents, frame.pids, frame.event);
    } finally {
      running = false;
    }
  });
}

export async function detachEvenings(deps: Pick<AppDeps, 'socialEvents'>, backend: UserBackend, a: string, b: string): Promise<void> {
  const removed = await backend.socialEvenings().detach(a, b, Date.now());
  if (removed.length === 0) return;
  const blocked = await backend.socialV2().isBlockedEither(a, b);
  for (const entry of removed) {
    emitSocialEvent(deps.socialEvents, [entry.guestPid], { t: 'evening', event: { type: 'evening_update', eveningId: entry.eveningId, change: 'cancelled' } });
    if (!blocked) {
      emitSocialEvent(deps.socialEvents, [entry.hostPid], { t: 'evening', event: { type: 'evening_update', eveningId: entry.eveningId, change: 'updated' } });
    }
  }
}
