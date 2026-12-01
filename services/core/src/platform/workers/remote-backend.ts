import type { DurableObjectNamespace } from '@cloudflare/workers-types';
import type { RemoteBackend, RemoteRoomStub } from '../../remote/backend.js';
import type { RemoteRoom } from './remote-room.js';

/** Appairages de télécommande d'un Worker : un Durable Object `RemoteRoom` par appairage, nommé par son identifiant. */
export function createDurableObjectRemoteBackend(namespace: DurableObjectNamespace<RemoteRoom>): RemoteBackend {
  return { room: (id) => namespace.getByName(id) as unknown as RemoteRoomStub };
}
