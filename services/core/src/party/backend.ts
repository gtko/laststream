import type { EntryVerdict, InviteVerdict, JoinCheck, LinkVerdict } from './room-core.js';
import type { ReportEntry, RoomInfo, RoomMeta } from './protocol.js';

export interface PartyRoomStub {
  init(meta: RoomMeta): Promise<'ok' | 'exists'>;
  info(): Promise<RoomInfo | null>;
  check(key: string, username?: string): Promise<JoinCheck | 'closed'>;
  keyMode(): Promise<'profile' | 'account' | null>;
  hostedBy?(accountId: string): Promise<boolean | null>;
  invite(requesterId: string): Promise<InviteVerdict>;
  connected(accountId: string): Promise<boolean>;
  inviteLink(requesterId: string, rotate: boolean): Promise<LinkVerdict>;
  enterGuest(guestId: string, name: string, epoch: number): Promise<EntryVerdict>;
  close(requesterId: string | null): Promise<'ok' | 'forbidden' | 'not_found'>;
  reports(requesterId: string | null): Promise<ReportEntry[] | 'forbidden' | 'not_found'>;
  deleteMessage(messageId: string): Promise<'ok' | 'not_found'>;
  fetch(request: Request): Promise<Response>;
}

export interface PartyBackend {
  room(id: string): PartyRoomStub;
}

export const IDENTITY_HEADER = 'x-party-identity';
