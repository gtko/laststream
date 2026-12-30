import type { ClaimResult } from './core.js';

export interface RemoteRoomStub {
  init(accountId: string, screenToken: string): Promise<'ok' | 'exists'>;
  claim(key: string, name: string): Promise<ClaimResult | { ok: false; reason: 'not_found' }>;
  fetch(request: Request): Promise<Response>;
}

export interface RemoteBackend {
  room(id: string): RemoteRoomStub;
}

export const REMOTE_TOKEN_HEADER = 'x-remote-token';
