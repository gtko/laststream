import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { AppDeps } from '../deps.js';
import type { App, Ctx } from '../http/app-env.js';
import { sendEmpty, sendJson } from '../http/respond.js';
import type { UserBackend } from '../user/repo.js';
import { scopeOf } from '../user/session.js';
import { parseWith, UserApiError } from '../user/validation.js';
import { PICK_MAX_DECK, pickMatches, type PickState } from './store.js';

/**
 * Choisir à plusieurs (LAST-1693), sous /user/profiles/:id/pick : une séance de « swipe » partagée par les profils du
 * compte (les téléphones du foyer). Pas de temps réel : chaque appareil relit l'état toutes les quelques secondes.
 *
 * - GET    /pick              → séance ouverte du compte ({ session: null } sinon)
 * - POST   /pick              → ouvre une séance avec sa pile (ferme la précédente)
 * - POST   /pick/:sid/join    → rejoint la séance
 * - POST   /pick/:sid/votes   → garder (1) ou passer (0), par lot
 * - DELETE /pick/:sid         → ferme la séance
 */

const KEY = z.string().regex(/^(movie|tv):\d{1,9}$/);
const IMG_PATH = z.string().regex(/^\/[A-Za-z0-9_-]{1,80}\.(jpg|png|webp)$/);
const cardSchema = z.object({
  k: KEY,
  n: z.string().trim().min(1).max(200),
  p: IMG_PATH.optional(),
  b: IMG_PATH.optional(),
  y: z.string().regex(/^\d{4}$/).optional(),
});
const openSchema = z.object({
  filters: z.object({
    media: z.enum(['movie', 'tv']),
    mood: z.string().regex(/^[a-z-]{1,20}$/).optional(),
    length: z.string().regex(/^[a-z0-9-]{1,20}$/).optional(),
  }),
  deck: z.array(cardSchema).min(2).max(PICK_MAX_DECK),
});
const votesSchema = z.object({ votes: z.array(z.object({ k: KEY, v: z.union([z.literal(0), z.literal(1)]) })).min(1).max(PICK_MAX_DECK) });
const SID = z.string().regex(/^[A-Za-z0-9-]{8,64}$/);

export function registerPickRoutes(router: App, deps: AppDeps, backend: UserBackend): void {
  const users = () => backend.users();

  /** Vue d'une séance pour un profil : participants (nom, avatar, nombre de votes), matchs, votes du profil. */
  async function view(state: PickState | undefined, accountId: string, profileId: string) {
    if (state === undefined) return { session: null };
    const profiles = await users().listProfiles(accountId);
    const voted = new Map<string, number>();
    for (const v of state.votes) voted.set(v.profileId, (voted.get(v.profileId) ?? 0) + 1);
    const members = state.members.map((id) => {
      const p = profiles.find((x) => x.id === id);
      return { id, name: p?.name ?? '?', avatar: p?.avatar ?? null, avatarColor: p?.avatarColor ?? null, voted: voted.get(id) ?? 0 };
    });
    const mine: Record<string, 0 | 1> = {};
    for (const v of state.votes) if (v.profileId === profileId) mine[v.item] = v.vote;
    const { matches, near } = pickMatches(state);
    const s = state.session;
    return {
      session: {
        id: s.id,
        createdBy: s.createdBy,
        filters: s.filters,
        deck: s.deck,
        createdAt: new Date(s.createdAt).toISOString(),
        expiresAt: new Date(s.expiresAt).toISOString(),
        members,
        joined: state.members.includes(profileId),
        mine,
        matches,
        near,
      },
    };
  }

  /** Séance ouverte demandée (`:sid`) ; 404 si elle est fermée, expirée ou d'un autre compte. */
  async function stateOf(c: Ctx, accountId: string): Promise<PickState> {
    const sid = parseWith(SID, c.req.param('sid'));
    const state = await users().pickState(accountId, Date.now(), sid);
    if (state === undefined) throw new UserApiError(404, 'pick_not_found');
    return state;
  }

  router.get('/profiles/:id/pick', async (c) => {
    const { account, profile } = await scopeOf(users(), c, deps.secret, true);
    return sendJson(c, await view(await users().pickState(account.id, Date.now()), account.id, profile.id));
  });

  router.post('/profiles/:id/pick', async (c) => {
    const { account, profile } = await scopeOf(users(), c, deps.secret, true);
    const body = parseWith(openSchema, c.get('body'));
    const id = randomUUID();
    const now = Date.now();
    await users().openPickSession({ id, accountId: account.id, profileId: profile.id, filters: body.filters, deck: body.deck, now });
    return sendJson(c, await view(await users().pickState(account.id, now, id), account.id, profile.id), 201);
  });

  router.post('/profiles/:id/pick/:sid/join', async (c) => {
    const { account, profile } = await scopeOf(users(), c, deps.secret, true);
    const state = await stateOf(c, account.id);
    if (!(await users().joinPickSession(state.session.id, profile.id, Date.now()))) throw new UserApiError(409, 'pick_full');
    return sendJson(c, await view(await users().pickState(account.id, Date.now(), state.session.id), account.id, profile.id));
  });

  router.post('/profiles/:id/pick/:sid/votes', async (c) => {
    const { account, profile } = await scopeOf(users(), c, deps.secret, true);
    const body = parseWith(votesSchema, c.get('body'));
    const state = await stateOf(c, account.id);
    const now = Date.now();
    // Voter fait participer : un appareil qui reprend une séance après un rechargement n'a pas à la rejoindre à nouveau.
    if (!state.members.includes(profile.id) && !(await users().joinPickSession(state.session.id, profile.id, now))) {
      throw new UserApiError(409, 'pick_full');
    }
    await users().recordPickVotes(state.session, profile.id, body.votes, now);
    return sendJson(c, await view(await users().pickState(account.id, now, state.session.id), account.id, profile.id));
  });

  router.delete('/profiles/:id/pick/:sid', async (c) => {
    const { account } = await scopeOf(users(), c, deps.secret, true);
    const sid = parseWith(SID, c.req.param('sid'));
    if (!(await users().endPickSession(account.id, sid, Date.now()))) throw new UserApiError(404, 'pick_not_found');
    return sendEmpty(c, 204);
  });
}
