import { createHash, randomBytes } from 'node:crypto';
import type { Secrets } from './core.js';

/**
 * Coquille de l'appairage (LAST-1690) : empreintes SHA-256 et tirages aléatoires, injectés dans le cœur pur
 * src/remote/core.ts, qui ne touche ni au hasard ni à node:crypto.
 */
export const nodeSecrets: Secrets = {
  hash: (secret) => createHash('sha256').update(secret).digest('hex'),
  pairKey: () => randomBytes(16).toString('base64url'),
  rid: () => randomBytes(9).toString('base64url'),
  token: () => randomBytes(32).toString('base64url'),
};

export const newToken = (): string => nodeSecrets.token();
export const newPairId = (): string => randomBytes(16).toString('base64url');
