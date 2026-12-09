import { ARM_TTL_MS, MAX_REMOTES, PAIR_KEY, REMOTE_IDLE_MS, SCREEN_IDLE_MS, TOKEN } from './protocol.js';

/**
 * État d'un appairage écran ↔ téléphones (LAST-1690), sans plateforme : le Durable Object RemoteRoom le garde dans son
 * stockage et lui délègue toutes les décisions. Les jetons et la clé du QR code ne sont jamais stockés en clair : seulement
 * leur empreinte SHA-256.
 */

/** Téléphone appairé. */
interface RemoteEntry {
  name: string;
  hash: string;
  createdAt: number;
  /** Dernière activité (connexion, commande) : au-delà de REMOTE_IDLE_MS, le jeton ne vaut plus. */
  seen: number;
}

export interface PairData {
  accountId: string;
  createdAt: number;
  screenHash: string;
  screenSeen: number;
  /** Clé du QR code en cours (empreinte et échéance), ou null. */
  arm: { hash: string; exp: number } | null;
  remotes: Record<string, RemoteEntry>;
}

/** Qui se connecte : l'écran, ou un téléphone (`rid`). */
export type Role = { role: 'screen' } | { role: 'remote'; rid: string; name: string };

export type ClaimResult = { ok: true; rid: string; token: string } | { ok: false; reason: 'expired' | 'invalid' | 'full' };

/**
 * Port vers l'empreinte et le hasard (coquille : src/remote/secrets.ts). Le cœur reste pur : mêmes entrées, mêmes sorties.
 */
export interface Secrets {
  /** Empreinte hexadécimale (SHA-256) d'un secret. */
  hash(secret: string): string;
  /** Nouvelle clé de QR code (22 caractères base64url). */
  pairKey(): string;
  /** Nouvel identifiant de téléphone. */
  rid(): string;
  /** Nouveau jeton de téléphone (43 caractères base64url). */
  token(): string;
}

/** Comparaison à durée constante de deux empreintes hexadécimales de même longueur. */
function sameHash(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export function createPair(accountId: string, screenToken: string, now: number, secrets: Secrets): PairData {
  return { accountId, createdAt: now, screenHash: secrets.hash(screenToken), screenSeen: now, arm: null, remotes: {} };
}

/** Appairage expiré : écran absent depuis trop longtemps. */
export const pairExpired = (data: PairData, now: number): boolean => now - data.screenSeen > SCREEN_IDLE_MS;

/** Retire les téléphones inactifs depuis trop longtemps ; vrai si quelque chose a changé. */
export function pruneRemotes(data: PairData, now: number): boolean {
  let changed = false;
  for (const [rid, entry] of Object.entries(data.remotes)) {
    if (now - entry.seen > REMOTE_IDLE_MS) {
      delete data.remotes[rid];
      changed = true;
    }
  }
  if (data.arm !== null && data.arm.exp <= now) {
    data.arm = null;
    changed = true;
  }
  return changed;
}

/** Nouvelle clé de QR code (remplace la précédente) ; rend la clé en clair, à afficher par l'écran seulement. */
export function arm(data: PairData, now: number, secrets: Secrets): { key: string; exp: number } {
  const key = secrets.pairKey();
  const exp = now + ARM_TTL_MS;
  data.arm = { hash: secrets.hash(key), exp };
  return { key, exp };
}

/** Échange de la clé du QR code contre un jeton de téléphone. La clé ne sert qu'une fois. */
export function claim(data: PairData, key: string, name: string, now: number, secrets: Secrets): ClaimResult {
  pruneRemotes(data, now);
  if (!PAIR_KEY.test(key) || data.arm === null) return { ok: false, reason: data.arm === null ? 'expired' : 'invalid' };
  if (!sameHash(secrets.hash(key), data.arm.hash)) return { ok: false, reason: 'invalid' };
  if (data.arm.exp <= now) {
    data.arm = null;
    return { ok: false, reason: 'expired' };
  }
  if (Object.keys(data.remotes).length >= MAX_REMOTES) return { ok: false, reason: 'full' };
  data.arm = null;
  const rid = secrets.rid();
  const token = secrets.token();
  data.remotes[rid] = { name, hash: secrets.hash(token), createdAt: now, seen: now };
  return { ok: true, rid, token };
}

/** Rôle porté par un jeton, ou undefined (inconnu, expiré). */
export function authenticate(data: PairData, token: string, now: number, secrets: Pick<Secrets, 'hash'>): Role | undefined {
  if (!TOKEN.test(token)) return undefined;
  const hash = secrets.hash(token);
  if (sameHash(hash, data.screenHash)) return pairExpired(data, now) ? undefined : { role: 'screen' };
  for (const [rid, entry] of Object.entries(data.remotes)) {
    if (sameHash(hash, entry.hash)) return now - entry.seen > REMOTE_IDLE_MS ? undefined : { role: 'remote', rid, name: entry.name };
  }
  return undefined;
}

/** Vrai si cette connexion est celle du téléphone `rid` (réponse « Parcourir » adressée à lui seul). */
export const isRemoteOf = (who: Role | null, rid: string): boolean => who !== null && who.role === 'remote' && who.rid === rid;

/** Liste des téléphones pour l'écran (sans empreinte). */
export function remoteList(data: PairData, online: ReadonlySet<string>): { rid: string; name: string; online: boolean }[] {
  return Object.entries(data.remotes)
    .sort(([, a], [, b]) => a.createdAt - b.createdAt)
    .map(([rid, entry]) => ({ rid, name: entry.name, online: online.has(rid) }));
}
