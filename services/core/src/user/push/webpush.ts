import type { webcrypto } from 'node:crypto';

/**
 * Web Push (LAST-1701) : chiffrement du message (RFC 8291, codage aes128gcm de la RFC 8188) et authentification du serveur
 * par VAPID (RFC 8292), avec la seule WebCrypto : même code sous Workers et sous Node, sans dépendance.
 *
 * Clés VAPID : paire P-256, publique en point non compressé (65 octets) et privée en scalaire (32 octets), toutes deux en
 * base64url (scripts/push-vapid-keys.mjs les génère). Le navigateur reçoit la publique pour s'abonner ; la privée signe le
 * jeton joint à chaque envoi.
 */

const enc = new TextEncoder();

export function toB64url(bytes: Uint8Array): string {
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function fromB64url(text: string): Uint8Array {
  const b64 = text.replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function concat(...parts: Uint8Array[]): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

const buf = (bytes: Uint8Array): Uint8Array<ArrayBuffer> => (bytes.buffer instanceof ArrayBuffer ? (bytes as Uint8Array<ArrayBuffer>) : new Uint8Array(bytes));

async function hkdf(salt: Uint8Array, ikm: Uint8Array, info: Uint8Array, length: number): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey('raw', buf(ikm), 'HKDF', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt: buf(salt), info: buf(info) }, key, length * 8);
  return new Uint8Array(bits);
}

/** Clé privée P-256 (scalaire `d`) et sa publique (point non compressé, 65 octets) en JWK, pour ECDH ou ECDSA. */
function privateJwk(publicKey: Uint8Array, privateKey: Uint8Array): webcrypto.JsonWebKey {
  if (publicKey.length !== 65 || publicKey[0] !== 4 || privateKey.length !== 32) throw new Error('clé P-256 invalide');
  return { kty: 'EC', crv: 'P-256', x: toB64url(publicKey.slice(1, 33)), y: toB64url(publicKey.slice(33, 65)), d: toB64url(privateKey), ext: true };
}

/** Taille d'enregistrement annoncée (un seul enregistrement : le message tient toujours dedans). */
const RECORD_SIZE = 4096;
/** Charge utile au plus (les services de push refusent au-delà d'environ 4 Ko chiffrés). */
const MAX_PAYLOAD_BYTES = 3000;

/** Clés de chiffrement côté serveur, injectables pour vérifier les vecteurs de la RFC ; tirées au hasard sinon. */
export interface EncryptOptions {
  salt?: Uint8Array;
  /** Paire éphémère : publique non compressée (65 octets) et privée (32 octets). */
  ephemeral?: { publicKey: Uint8Array; privateKey: Uint8Array };
}

/**
 * Chiffre `payload` pour un abonnement (`p256dh` : publique du navigateur, `auth` : secret d'authentification, base64url).
 * Renvoie le corps aes128gcm : en-tête (sel, taille d'enregistrement, clé publique éphémère) puis texte chiffré.
 */
export async function encryptPayload(payload: Uint8Array, p256dh: string, auth: string, options: EncryptOptions = {}): Promise<Uint8Array> {
  if (payload.length > MAX_PAYLOAD_BYTES) throw new Error('message trop long');
  const uaPublic = fromB64url(p256dh);
  const authSecret = fromB64url(auth);
  if (uaPublic.length !== 65 || authSecret.length < 16) throw new Error('abonnement invalide');

  let asPublic: Uint8Array;
  let asPrivate: webcrypto.CryptoKey;
  if (options.ephemeral) {
    asPublic = options.ephemeral.publicKey;
    asPrivate = await crypto.subtle.importKey('jwk', privateJwk(asPublic, options.ephemeral.privateKey), { name: 'ECDH', namedCurve: 'P-256' }, false, ['deriveBits']);
  } else {
    const pair = (await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits'])) as webcrypto.CryptoKeyPair;
    asPublic = new Uint8Array((await crypto.subtle.exportKey('raw', pair.publicKey)) as ArrayBuffer);
    asPrivate = pair.privateKey;
  }
  const uaKey = await crypto.subtle.importKey('raw', buf(uaPublic), { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const ecdhSecret = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: uaKey } as webcrypto.EcdhKeyDeriveParams, asPrivate, 256));

  const ikm = await hkdf(authSecret, ecdhSecret, concat(enc.encode('WebPush: info\0'), uaPublic, asPublic), 32);
  const salt = options.salt ?? crypto.getRandomValues(new Uint8Array(16));
  const cek = await hkdf(salt, ikm, enc.encode('Content-Encoding: aes128gcm\0'), 16);
  const nonce = await hkdf(salt, ikm, enc.encode('Content-Encoding: nonce\0'), 12);

  // Un seul enregistrement, le dernier : délimiteur 0x02, sans remplissage.
  const key = await crypto.subtle.importKey('raw', buf(cek), 'AES-GCM', false, ['encrypt']);
  const cipher = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: buf(nonce) }, key, concat(payload, new Uint8Array([2]))));

  const header = new Uint8Array(16 + 4 + 1 + asPublic.length);
  header.set(salt, 0);
  new DataView(header.buffer).setUint32(16, RECORD_SIZE);
  header[20] = asPublic.length;
  header.set(asPublic, 21);
  return concat(header, cipher);
}

/** Clés VAPID du serveur (base64url). */
export interface VapidKeys {
  publicKey: string;
  privateKey: string;
  /** Contact annoncé aux services de push : « mailto:… » ou adresse https. */
  subject: string;
}

/** Jeton VAPID (JWT ES256) pour l'origine du service de push, valable 12 h. */
export async function vapidToken(audience: string, keys: VapidKeys, nowSec: number): Promise<string> {
  const header = toB64url(enc.encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const claims = toB64url(enc.encode(JSON.stringify({ aud: audience, exp: nowSec + 12 * 3600, sub: keys.subject })));
  const unsigned = `${header}.${claims}`;
  const key = await crypto.subtle.importKey('jwk', privateJwk(fromB64url(keys.publicKey), fromB64url(keys.privateKey)), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  // WebCrypto signe au format r‖s (64 octets), celui qu'attend un JWS ES256.
  const signature = new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, enc.encode(unsigned)));
  return `${unsigned}.${toB64url(signature)}`;
}

/** Abonnement Web Push d'un navigateur (PushSubscription.toJSON()). */
export interface WebPushTarget {
  endpoint: string;
  p256dh: string;
  auth: string;
}

/** Résultat d'un envoi : remis au service, abonnement mort (à effacer) ou échec passager. */
export type SendResult = 'ok' | 'gone' | 'error';

/**
 * Envoie un message chiffré à un abonnement. 404 et 410 : l'abonnement n'existe plus (navigateur désinstallé, permission
 * retirée). Délai de conservation 24 h : un appareil éteint le reçoit à son réveil.
 */
export async function sendWebPush(target: WebPushTarget, payload: string, keys: VapidKeys, doFetch: typeof fetch = fetch): Promise<SendResult> {
  const url = new URL(target.endpoint);
  const body = await encryptPayload(enc.encode(payload), target.p256dh, target.auth);
  const jwt = await vapidToken(url.origin, keys, Math.floor(Date.now() / 1000));
  const res = await doFetch(target.endpoint, {
    method: 'POST',
    headers: {
      authorization: `vapid t=${jwt}, k=${keys.publicKey}`,
      'content-encoding': 'aes128gcm',
      'content-type': 'application/octet-stream',
      ttl: '86400',
      urgency: 'normal',
    },
    body: buf(body),
  });
  await res.body?.cancel().catch(() => undefined);
  if (res.status === 404 || res.status === 410) return 'gone';
  return res.ok ? 'ok' : 'error';
}

/**
 * Services de push acceptés pour un abonnement : ceux des navigateurs (Chrome/Edge/Opera, Firefox, Safari, Windows). Le
 * serveur poste vers l'adresse fournie par le client : tout autre hôte est refusé (pas de requête vers un hôte arbitraire).
 */
const PUSH_HOSTS = ['fcm.googleapis.com', 'android.googleapis.com', 'updates.push.services.mozilla.com', 'web.push.apple.com', 'notify.windows.com'];

export function isAllowedPushEndpoint(endpoint: string): boolean {
  let url: URL;
  try {
    url = new URL(endpoint);
  } catch {
    return false;
  }
  if (url.protocol !== 'https:' || url.port !== '' || url.username !== '' || url.password !== '') return false;
  const host = url.hostname.toLowerCase();
  return PUSH_HOSTS.some((h) => host === h || host.endsWith('.' + h));
}
