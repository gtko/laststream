import { z } from 'zod';
import type { AppDeps } from '../../deps.js';
import type { App } from '../../http/app-env.js';
import { sendJson } from '../../http/respond.js';
import type { UserBackend } from '../repo.js';
import { scopeOf } from '../session.js';
import { parseWith, UserApiError } from '../validation.js';
import { rankCandidates } from './rank-core.js';
import { featureVector, RECO_KINDS, topFeatures } from './taste-core.js';

/**
 * Algorithme de recommandation, sous /user/profiles/:id/reco. Le calcul se fait ici, sur le serveur ; chaque profil du
 * foyer a son propre goût.
 *
 * - POST /reco/events → signaux de l'app par lot (affichages, fiches, lectures, ajouts, « Pas pour moi »…) → { accepted }
 * - POST /reco/rank   → classe des candidats pour ce profil (ou un groupe : `with`) → { items: [{ item, score, explore, why }] }
 * - GET  /reco/taste  → goût du profil (traits les plus aimés et rejetés), pour la transparence
 */

/** Signaux par lot, candidats par classement. */
export const MAX_EVENTS = 50;
export const MAX_CANDIDATES = 200;

const ITEM = z.string().regex(/^(movie|tv):\d{1,9}$/);
const ID_LIST = (max: number) => z.array(z.number().int().min(0).max(1e9)).max(max);
const featuresSchema = z
  .object({
    g: ID_LIST(8).optional(),
    l: z.string().regex(/^[a-z]{2}$/).optional(),
    y: z.number().int().min(1870).max(2100).optional(),
    c: z.array(z.string().regex(/^[A-Z]{2}$/)).max(3).optional(),
    p: ID_LIST(8).optional(),
    k: ID_LIST(12).optional(),
  })
  .strict();
const CONTEXT = {
  device: z.enum(['tv', 'mobile', 'desktop']).optional(),
  hour: z.number().int().min(0).max(23).optional(),
};
const eventSchema = z.object({
  k: z.enum(RECO_KINDS),
  i: ITEM,
  s: z.string().regex(/^[a-z][a-z0-9-]{0,31}$/).optional(),
  v: z.number().min(-1).max(10).optional(),
  x: z.boolean().optional(),
  f: featuresSchema.optional(),
  ...CONTEXT,
});
const eventsSchema = z.object({ events: z.array(eventSchema).min(1).max(MAX_EVENTS) });
const rankSchema = z.object({
  candidates: z.array(z.object({ i: ITEM, f: featuresSchema.optional() })).min(1).max(MAX_CANDIDATES),
  /** Autres profils du compte présents (soirée à plusieurs). */
  with: z.array(z.string().min(1).max(64)).max(11).optional(),
  explore: z.boolean().optional(),
  ...CONTEXT,
});

export function registerRecoRoutes(router: App, deps: AppDeps, backend: UserBackend): void {
  const users = () => backend.users();
  const reco = () => backend.reco();

  router.post('/profiles/:id/reco/events', async (c) => {
    const { profile } = await scopeOf(users(), c, deps.secret, false);
    const { events } = parseWith(eventsSchema, c.get('body'));
    const accepted = await reco().recordRecoEvents(
      profile.id,
      events.map((e) => ({ kind: e.k, item: e.i, surface: e.s, device: e.device, hour: e.hour, value: e.v, explore: e.x, features: e.f })),
      Date.now(),
    );
    return sendJson(c, { accepted });
  });

  router.post('/profiles/:id/reco/rank', async (c) => {
    const { account, profile } = await scopeOf(users(), c, deps.secret, false);
    const body = parseWith(rankSchema, c.get('body'));
    const others = body.with ?? [];
    for (const id of others) {
      if ((await users().findProfile(account.id, id)) === undefined) throw new UserApiError(404, 'profile_not_found');
    }
    const items = body.candidates.map((cand) => cand.i);
    const inputs = await reco().getRankingInputs([profile.id, ...others.filter((id) => id !== profile.id)], items, Date.now());
    const candidates = body.candidates.map((cand) => ({ item: cand.i, features: featureVector(cand.i, cand.f ?? {}) }));
    const seed = Math.floor(Math.random() * 2 ** 31);
    const ranked = rankCandidates(candidates, { ...inputs, ctx: { hour: body.hour ?? null, device: body.device ?? null } }, seed, body.explore === false ? 0 : undefined);
    return sendJson(c, { items: ranked.map((r) => ({ ...r, score: Math.round(r.score * 1000) / 1000 })), signals: inputs.signals });
  });

  router.get('/profiles/:id/reco/taste', async (c) => {
    const { profile } = await scopeOf(users(), c, deps.secret, false);
    const taste = await reco().getRecoTaste(profile.id);
    const { liked, disliked } = topFeatures(taste?.vector ?? {}, 20);
    return sendJson(c, { signals: taste?.signals ?? 0, liked, disliked });
  });
}
