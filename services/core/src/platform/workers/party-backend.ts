import type { DurableObjectNamespace } from '@cloudflare/workers-types';
import type { PartyBackend, PartyRoomStub } from '../../party/backend.js';
import type { PartyRoom } from './party-room.js';

export function createDurableObjectPartyBackend(namespace: DurableObjectNamespace<PartyRoom>): PartyBackend {
  return { room: (id) => namespace.getByName(id) as unknown as PartyRoomStub };
}
