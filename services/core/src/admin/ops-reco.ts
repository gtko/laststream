import { z } from 'zod';
import type { App, Ctx } from '../http/app-env.js';
import { queryParams, sendJson } from '../http/respond.js';
import type { RecoRepo } from '../user/repo.js';
import { topFeatures } from '../user/reco/taste-core.js';
import type { Session } from '../user/session.js';
import { parseWith, UserApiError } from '../user/validation.js';

/**
 * Suivi de l'algorithme de recommandation dans l'administration (lecture seule) :
 * - GET /admin/reco                 → tableau de bord (volumes par jour, entonnoir, exploration, profils, traits aimés)
 * - GET /admin/reco/events          → derniers signaux de tous les profils (?limit=)
 * - GET /admin/reco/profiles        → profils qui ont un goût
 * - GET /admin/reco/profiles/:pid   → goût d'un profil (traits aimés et rejetés) et ses derniers signaux
 */

export interface RecoAdminContext {
  owner(c: Ctx): Promise<Session>;
  reco(): RecoRepo;
}

const limitQuery = z.object({ limit: z.coerce.number().int().min(1).max(500).default(100) });
const PROFILE_ID = z.string().min(1).max(64);

export function registerRecoAdminRoutes(router: App, ctx: RecoAdminContext): void {
  router.get('/reco', async (c) => {
    await ctx.owner(c);
    return sendJson(c, await ctx.reco().getRecoOverview(Date.now()));
  });

  router.get('/reco/events', async (c) => {
    await ctx.owner(c);
    const { limit } = parseWith(limitQuery, queryParams(c));
    return sendJson(c, { events: await ctx.reco().listRecoEvents(limit) });
  });

  router.get('/reco/profiles', async (c) => {
    await ctx.owner(c);
    const { limit } = parseWith(limitQuery, queryParams(c));
    return sendJson(c, { profiles: await ctx.reco().listRecoProfiles(Date.now(), limit) });
  });

  router.get('/reco/profiles/:pid', async (c) => {
    await ctx.owner(c);
    const pid = parseWith(PROFILE_ID, c.req.param('pid'));
    const taste = await ctx.reco().getRecoTaste(pid);
    if (taste === undefined) throw new UserApiError(404, 'profile_not_found');
    const { liked, disliked } = topFeatures(taste.vector, 30);
    return sendJson(c, { signals: taste.signals, updatedAt: taste.updatedAt, liked, disliked, events: await ctx.reco().listRecoEvents(60, pid) });
  });
}
