import { z } from 'zod';
import type { AppDeps } from '../../deps.js';
import type { App } from '../../http/app-env.js';
import { sendJson } from '../../http/respond.js';
import type { UserBackend } from '../repo.js';
import { scopeOf } from '../session.js';
import { parseWith, UserApiError } from '../validation.js';
import { pushConfig, sendTo } from './send.js';
import { PUSH_TOPICS, pushSubscriptionId } from './store.js';
import { isAllowedPushEndpoint } from './webpush.js';

/**
 * Notifications push (LAST-1701), sous /user/profiles/:id/push. L'appareil est désigné par son adresse Web Push ou son
 * jeton FCM (`endpoint`), jamais renvoyés par le serveur.
 *
 * - GET  /push          → voies disponibles : { web: { publicKey } | null, fcm: { projectId, appId, apiKey, senderId } | null }
 * - POST /push/lookup   → sujets de cet appareil pour ce profil ({ topics: null } s'il n'est pas abonné)
 * - PUT  /push          → abonne (ou met à jour) cet appareil ; topics vide = désabonne
 * - POST /push/remove   → désabonne cet appareil
 * - POST /push/test     → envoie une notification d'essai à cet appareil
 */

const B64URL = z.string().regex(/^[A-Za-z0-9_-]+$/);
const ENDPOINT = z.string().min(8).max(1000);
const subscribeSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('web'),
    endpoint: ENDPOINT,
    keys: z.object({ p256dh: B64URL.min(80).max(100), auth: B64URL.min(16).max(40) }),
    topics: z.array(z.enum(PUSH_TOPICS)).max(PUSH_TOPICS.length),
    lang: z.string().regex(/^[a-zA-Z]{2,3}(-[a-zA-Z0-9]{2,8})?$/).default('fr'),
  }),
  z.object({
    kind: z.literal('fcm'),
    endpoint: z.string().regex(/^[A-Za-z0-9_:.-]{20,1000}$/),
    topics: z.array(z.enum(PUSH_TOPICS)).max(PUSH_TOPICS.length),
    lang: z.string().regex(/^[a-zA-Z]{2,3}(-[a-zA-Z0-9]{2,8})?$/).default('fr'),
  }),
]);
const deviceSchema = z.object({ endpoint: ENDPOINT });

export function registerPushRoutes(router: App, deps: AppDeps, backend: UserBackend): void {
  const users = () => backend.users();
  const push = () => backend.push();

  router.get('/profiles/:id/push', async (c) => {
    await scopeOf(users(), c, deps.secret, false);
    const config = pushConfig();
    return sendJson(c, { web: config.vapid ? { publicKey: config.vapid.publicKey } : null, fcm: config.fcmClient ?? null });
  });

  router.post('/profiles/:id/push/lookup', async (c) => {
    const { profile } = await scopeOf(users(), c, deps.secret, false);
    const { endpoint } = parseWith(deviceSchema, c.get('body'));
    return sendJson(c, { topics: await push().pushSubscriptionTopics(await pushSubscriptionId(profile.id, endpoint), profile.id) });
  });

  router.put('/profiles/:id/push', async (c) => {
    const { profile } = await scopeOf(users(), c, deps.secret, false);
    const body = parseWith(subscribeSchema, c.get('body'));
    const config = pushConfig();
    if ((body.kind === 'web' ? config.vapid : config.fcm) === undefined) throw new UserApiError(404, 'push_unavailable');
    // Le serveur postera vers cette adresse : seuls les services de push des navigateurs sont acceptés.
    if (body.kind === 'web' && !isAllowedPushEndpoint(body.endpoint)) throw new UserApiError(400, 'push_endpoint_refused');
    const topics = [...new Set(body.topics)];
    await push().savePushSubscription(await pushSubscriptionId(profile.id, body.endpoint), {
      profileId: profile.id,
      kind: body.kind,
      endpoint: body.endpoint,
      p256dh: body.kind === 'web' ? body.keys.p256dh : null,
      auth: body.kind === 'web' ? body.keys.auth : null,
      topics,
      lang: body.lang.slice(0, 2).toLowerCase(),
      now: Date.now(),
    });
    return sendJson(c, { topics: topics.length > 0 ? topics : null });
  });

  router.post('/profiles/:id/push/remove', async (c) => {
    const { profile } = await scopeOf(users(), c, deps.secret, false);
    const { endpoint } = parseWith(deviceSchema, c.get('body'));
    await push().removePushSubscription(await pushSubscriptionId(profile.id, endpoint), profile.id);
    return sendJson(c, { topics: null });
  });

  router.post('/profiles/:id/push/test', async (c) => {
    const { profile } = await scopeOf(users(), c, deps.secret, false);
    const { endpoint } = parseWith(deviceSchema, c.get('body'));
    const target = await push().pushTarget(await pushSubscriptionId(profile.id, endpoint), profile.id);
    if (target === undefined) throw new UserApiError(404, 'push_not_subscribed');
    const en = target.lang === 'en';
    const result = await sendTo(
      target,
      {
        title: en ? 'Notifications are on' : 'Les notifications sont activées',
        body: en ? `${profile.name}, Laststream will let you know here.` : `${profile.name}, Laststream te préviendra ici.`,
        url: '#/settings',
        tag: 'laststream-test',
      },
      pushConfig(),
      deps.fetch ?? fetch,
    );
    if (result === 'gone') await push().removePushSubscription(target.id, profile.id);
    return sendJson(c, { result });
  });
}
