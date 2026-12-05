import type { SendResult } from './webpush.js';
import { toB64url } from './webpush.js';

/**
 * Firebase Cloud Messaging (LAST-1701) : envoi vers l'app Android par l'API HTTP v1. Le serveur s'authentifie avec un compte
 * de service Google (clé JSON, secret FCM_SERVICE_ACCOUNT) : jeton OAuth demandé avec un JWT RS256 signé par WebCrypto,
 * gardé en mémoire de l'isolat jusqu'à 5 min de son expiration.
 *
 * Messages « data » seulement : l'app construit elle-même la notification (titre, texte, adresse à ouvrir), même tuée.
 */

/** Champs utiles de la clé JSON d'un compte de service. */
export interface ServiceAccount {
  projectId: string;
  clientEmail: string;
  privateKey: string;
}

/** Lit la clé JSON du compte de service ; undefined si elle est absente ou incomplète. */
export function parseServiceAccount(raw: string | undefined): ServiceAccount | undefined {
  if (!raw) return undefined;
  try {
    const json = JSON.parse(raw) as Record<string, unknown>;
    const projectId = json.project_id;
    const clientEmail = json.client_email;
    const privateKey = json.private_key;
    if (typeof projectId !== 'string' || typeof clientEmail !== 'string' || typeof privateKey !== 'string') return undefined;
    if (!privateKey.includes('BEGIN PRIVATE KEY')) return undefined;
    return { projectId, clientEmail, privateKey };
  } catch {
    return undefined;
  }
}

const enc = new TextEncoder();
const SCOPE = 'https://www.googleapis.com/auth/firebase.messaging';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';

function pemToDer(pem: string): Uint8Array<ArrayBuffer> {
  const b64 = pem.replace(/-----[^-]+-----/g, '').replace(/\s+/g, '');
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** JWT d'assertion du compte de service (RS256), valable 1 h. */
export async function serviceAccountAssertion(account: ServiceAccount, nowSec: number): Promise<string> {
  const header = toB64url(enc.encode(JSON.stringify({ alg: 'RS256', typ: 'JWT' })));
  const claims = toB64url(enc.encode(JSON.stringify({ iss: account.clientEmail, scope: SCOPE, aud: TOKEN_URL, iat: nowSec, exp: nowSec + 3600 })));
  const unsigned = `${header}.${claims}`;
  const key = await crypto.subtle.importKey('pkcs8', pemToDer(account.privateKey), { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign']);
  const signature = new Uint8Array(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, enc.encode(unsigned)));
  return `${unsigned}.${toB64url(signature)}`;
}

let cached: { email: string; token: string; until: number } | undefined;

/** Oublie le jeton gardé (tests). */
export function resetFcmTokenCache(): void {
  cached = undefined;
}

async function accessToken(account: ServiceAccount, doFetch: typeof fetch): Promise<string | undefined> {
  const now = Date.now();
  if (cached !== undefined && cached.email === account.clientEmail && cached.until > now) return cached.token;
  const assertion = await serviceAccountAssertion(account, Math.floor(now / 1000));
  const res = await doFetch(TOKEN_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion }).toString(),
  });
  if (!res.ok) {
    await res.body?.cancel().catch(() => undefined);
    console.error('[push][fcm] jeton OAuth refusé', res.status);
    return undefined;
  }
  const json = (await res.json()) as { access_token?: unknown; expires_in?: unknown };
  if (typeof json.access_token !== 'string') return undefined;
  const ttl = typeof json.expires_in === 'number' ? json.expires_in : 3600;
  cached = { email: account.clientEmail, token: json.access_token, until: now + Math.max(60, ttl - 300) * 1000 };
  return json.access_token;
}

/**
 * Codes d'erreur FCM d'un jeton d'appareil qui n'est plus valable (app désinstallée, jeton renouvelé, autre projet).
 * INVALID_ARGUMENT n'en fait pas partie : il peut venir du message lui-même, et effacerait alors tous les abonnements.
 */
const GONE = new Set(['UNREGISTERED', 'SENDER_ID_MISMATCH']);

/** Envoie un message « data » (valeurs texte) au jeton d'appareil `token`. */
export async function sendFcm(token: string, data: Record<string, string>, account: ServiceAccount, doFetch: typeof fetch = fetch): Promise<SendResult> {
  const bearer = await accessToken(account, doFetch);
  if (bearer === undefined) return 'error';
  const res = await doFetch(`https://fcm.googleapis.com/v1/projects/${encodeURIComponent(account.projectId)}/messages:send`, {
    method: 'POST',
    headers: { authorization: `Bearer ${bearer}`, 'content-type': 'application/json' },
    body: JSON.stringify({ message: { token, data, android: { priority: 'normal', ttl: '86400s' } } }),
  });
  if (res.ok) {
    await res.body?.cancel().catch(() => undefined);
    return 'ok';
  }
  let code = '';
  try {
    const json = (await res.json()) as { error?: { status?: string; details?: Array<{ errorCode?: string }> } };
    code = json.error?.details?.find((d) => typeof d.errorCode === 'string')?.errorCode ?? json.error?.status ?? '';
  } catch {
    // corps illisible
  }
  if (res.status === 401) cached = undefined;
  if (res.status === 404 || GONE.has(code)) return 'gone';
  return 'error';
}
