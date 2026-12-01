import type { ClaimResult } from './core.js';

/**
 * Accès aux appairages de télécommande (LAST-1690). Seule la plateforme Workers en fournit un (Durable Object `RemoteRoom`,
 * un par appairage) ; sous Node il est absent et les routes /remote répondent 501.
 */
export interface RemoteRoomStub {
  /** Crée l'appairage (une seule fois) pour ce compte, avec l'empreinte du jeton de l'écran. */
  init(accountId: string, screenToken: string): Promise<'ok' | 'exists'>;
  /** Échange la clé du QR code contre un jeton de téléphone ; `not_found` : appairage inexistant ou effacé. */
  claim(key: string, name: string): Promise<ClaimResult | { ok: false; reason: 'not_found' }>;
  /** Mise à niveau WebSocket (jeton dans l'en-tête interne `x-remote-token`, posé par handleRemoteWs). */
  fetch(request: Request): Promise<Response>;
}

export interface RemoteBackend {
  room(id: string): RemoteRoomStub;
}

/** En-tête interne entre le Worker et le Durable Object : jeton présenté par le client (jamais transmis dans l'URL au DO). */
export const REMOTE_TOKEN_HEADER = 'x-remote-token';
