import { z } from 'zod';
import type { AppDeps } from '../../deps.js';
import type { App, Ctx } from '../../http/app-env.js';
import { sendEmpty } from '../../http/respond.js';
import type { UserBackend } from '../repo.js';
import { sessionOf } from '../session.js';
import { parseWith } from '../validation.js';
import { APP_EVENTS, captureOnboarding, type OnboardingEvent, type OnboardingProps } from './track.js';

const eventSchema = z
  .object({
    event: z.enum(APP_EVENTS),
    etape: z.enum(['compte', 'membres', 'sources', 'film']).optional(),
    plateforme: z.enum(['web', 'windows', 'macos', 'linux', 'android', 'tv']).optional(),
    type: z.enum(['extension', 'mediatheque']).optional(),
    fonction: z.string().regex(/^[a-z][a-z0-9-]{1,30}$/).optional(),
    version: z.string().regex(/^\d{1,3}\.\d{1,3}\.\d{1,4}$/).optional(),
  })
  .strict();

export function afterOnboardingResponse(c: Ctx, task: Promise<unknown>): void {
  const safe = task.catch(() => undefined);
  try {
    c.executionCtx.waitUntil(safe);
  } catch {
    void safe;
  }
}

export function trackOnboarding(...[c, deps, accountId, event, props]: [c: Ctx, deps: AppDeps, accountId: string, event: OnboardingEvent, props?: OnboardingProps]): void {
  afterOnboardingResponse(c, captureOnboarding({ accountId, secret: deps.secret, event, props }, deps.fetch));
}

export function registerOnboardingRoutes(router: App, deps: AppDeps, backend: UserBackend): void {
  router.post('/onboarding/event', async (c) => {
    const session = await sessionOf(backend.users(), c);
    const { event, ...props } = parseWith(eventSchema, c.get('body'));
    const role = session.lockedProfileId === null ? 'titulaire' : 'membre';
    trackOnboarding(c, deps, session.account.id, event, { ...props, role });
    return sendEmpty(c, 204);
  });
}
