import { type ClaimResult, type PairData, type Role, arm as armWith, authenticate as authenticateWith, claim as claimWith, createPair as createPairWith } from './core.js';
import { nodeSecrets } from './secrets.js';

/**
 * Appairage prêt à l'emploi pour la coquille (Durable Object RemoteRoom) : le cœur pur src/remote/core.ts avec les
 * secrets réels (SHA-256 et hasard de node:crypto) déjà branchés.
 */
export type { ClaimResult, PairData, Role } from './core.js';
export { isRemoteOf, pairExpired, pruneRemotes, remoteList } from './core.js';

export const createPair = (accountId: string, screenToken: string, now: number): PairData => createPairWith(accountId, screenToken, now, nodeSecrets);
export const arm = (data: PairData, now: number): { key: string; exp: number } => armWith(data, now, nodeSecrets);
export const claim = (data: PairData, key: string, name: string, now: number): ClaimResult => claimWith(data, key, name, now, nodeSecrets);
export const authenticate = (data: PairData, token: string, now: number): Role | undefined => authenticateWith(data, token, now, nodeSecrets);
