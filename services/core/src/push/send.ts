import { runtimeEnv } from '../platform/index.js';
import type { UserRepo } from '../user/repo.js';
import { parseServiceAccount, sendFcm, type ServiceAccount } from './fcm.js';
import type { PushTarget } from './store.js';
import { sendWebPush, type SendResult, type VapidKeys } from './webpush.js';

/**
 * Configuration et envoi des notifications push (LAST-1701). Variables lues à la demande :
 * - Web Push : VAPID_PUBLIC_KEY (publique, aussi dans wrangler.jsonc) et VAPID_PRIVATE_KEY (secret) ; VAPID_SUBJECT
 *   facultatif (contact annoncé aux services de push, https://laststream.app par défaut).
 * - Android (FCM) : FCM_SERVICE_ACCOUNT (secret : clé JSON d'un compte de service du projet Firebase) pour envoyer ;
 *   FCM_APP_ID, FCM_API_KEY, FCM_SENDER_ID (identifiants publics de l'app Android dans ce projet) pour que l'app s'inscrive.
 * Sans elles, la voie correspondante est simplement absente : rien n'est proposé à l'utilisateur.
 */

/** Notification à afficher : titre, texte, adresse ouverte au toucher (« #/retro/2026-11 »), étiquette (remplace la précédente). */
export interface PushMessage {
  title: string;
  body: string;
  url: string;
  tag: string;
}

export interface PushConfig {
  vapid?: VapidKeys;
  fcm?: ServiceAccount;
  /** Identifiants publics de l'app Android, envoyés à l'app pour initialiser Firebase sans google-services.json. */
  fcmClient?: { projectId: string; appId: string; apiKey: string; senderId: string };
}

function value(name: string): string | undefined {
  const raw = runtimeEnv().get(name)?.trim();
  return raw ? raw : undefined;
}

export function pushConfig(): PushConfig {
  const publicKey = value('VAPID_PUBLIC_KEY');
  const privateKey = value('VAPID_PRIVATE_KEY');
  const vapid = publicKey && privateKey ? { publicKey, privateKey, subject: value('VAPID_SUBJECT') ?? 'https://laststream.app' } : undefined;
  const fcm = parseServiceAccount(value('FCM_SERVICE_ACCOUNT'));
  const appId = value('FCM_APP_ID');
  const apiKey = value('FCM_API_KEY');
  const senderId = value('FCM_SENDER_ID');
  const fcmClient = fcm && appId && apiKey && senderId ? { projectId: fcm.projectId, appId, apiKey, senderId } : undefined;
  return { vapid, fcm: fcmClient ? fcm : undefined, fcmClient };
}

export const pushEnabled = (config: PushConfig): boolean => config.vapid !== undefined || config.fcm !== undefined;

/** Envoie un message à un appareil, par la voie de son abonnement. Une voie non configurée compte comme un échec passager. */
export async function sendTo(target: PushTarget, message: PushMessage, config: PushConfig, doFetch: typeof fetch = fetch): Promise<SendResult> {
  try {
    if (target.kind === 'web') {
      if (config.vapid === undefined || target.p256dh === null || target.auth === null) return 'error';
      return await sendWebPush({ endpoint: target.endpoint, p256dh: target.p256dh, auth: target.auth }, JSON.stringify(message), config.vapid, doFetch);
    }
    if (config.fcm === undefined) return 'error';
    return await sendFcm(target.endpoint, { title: message.title, body: message.body, url: message.url, tag: message.tag }, config.fcm, doFetch);
  } catch (err) {
    console.error('[push] envoi échoué', target.kind, err instanceof Error ? err.name : 'inconnue');
    return 'error';
  }
}

/** Envois en parallèle au plus. */
const CONCURRENCY = 8;

/**
 * Envoie chaque message à ses appareils, puis enregistre le bilan (abonnements morts retirés, échecs comptés).
 * Renvoie le nombre d'envois remis.
 */
export async function deliver(
  users: UserRepo,
  batch: ReadonlyArray<{ targets: readonly PushTarget[]; message: (target: PushTarget) => PushMessage }>,
  config: PushConfig,
  doFetch: typeof fetch = fetch,
): Promise<number> {
  const work = batch.flatMap((item) => item.targets.map((target) => ({ target, message: item.message(target) })));
  const ok: string[] = [];
  const gone: string[] = [];
  const failed: string[] = [];
  let next = 0;
  const worker = async (): Promise<void> => {
    while (next < work.length) {
      const { target, message } = work[next++]!;
      const result = await sendTo(target, message, config, doFetch);
      (result === 'ok' ? ok : result === 'gone' ? gone : failed).push(target.id);
    }
  };
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, work.length) }, worker));
  if (ok.length + gone.length + failed.length > 0) await users.recordPushResults({ ok, gone, failed });
  if (gone.length + failed.length > 0) console.warn('[push] bilan', { ok: ok.length, gone: gone.length, failed: failed.length });
  return ok.length;
}
