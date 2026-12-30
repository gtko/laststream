import { social, withQuery } from './socialHttp';
import { UserApiError } from './userApi';
import type {
  Conversation, FriendLibrary, FriendNote, FriendsResponse, FriendView, Handle, HistoryItem, MediaRef, Message,
  MessageContext, Note, RequestOutcome, SocialMe, Status, Watching,
} from '@laststream/protocol/social';

export type {
  Conversation, FriendLibrary, FriendRequest, FriendView, FriendsResponse, Handle, HistoryItem, LibraryItem, MediaRef, Message,
  MessageContext, Note, RequestOutcome, SocialMe, Status, Watching,
} from '@laststream/protocol/social';

export type NewNote = MediaRef & { pos: number; kind: 'text' | 'emoji'; body: string };

const enc = encodeURIComponent;

const TAG_ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
const TAG_LENGTH = 4;
const NAME_MIN = 2;
const NAME_MAX = 20;
const NAME_RE = /^[\p{L}\p{N} _-]+$/u;

export function validateHandle(input: string): Handle | null {
  if (typeof input !== 'string') return null;
  const parts = input.split('#');
  if (parts.length !== 2) return null;
  const name = (parts[0] ?? '').trim().normalize('NFC');
  const tag = (parts[1] ?? '').trim().toUpperCase();
  const nameLength = Array.from(name).length;
  if (nameLength < NAME_MIN || nameLength > NAME_MAX || !NAME_RE.test(name)) return null;
  if (tag.length !== TAG_LENGTH || !Array.from(tag).every((c) => TAG_ALPHABET.includes(c))) return null;
  return { name, tag, full: `${name}#${tag}` };
}

export const getMe = () => social<SocialMe>('GET', '/me');
export const putStatus = (status: Status) => social<{ status: Status }>('PUT', '/status', { status });

export const getFriends = () => social<FriendsResponse>('GET', '/friends');
export async function sendFriendRequest(handle: string): Promise<RequestOutcome> {
  const h = validateHandle(handle);
  if (!h) throw new UserApiError(400, 'invalid_handle');
  return social<RequestOutcome>('POST', '/requests', { handle: h.full });
}
export const acceptFriendRequest = (pid: string) => social<{ friend: FriendView }>('POST', `/requests/${enc(pid)}/accept`);
export const declineFriendRequest = (pid: string) => social<void>('DELETE', `/requests/${enc(pid)}`);
export const removeFriend = (pid: string) => social<void>('DELETE', `/friends/${enc(pid)}`);
export const getFriendLibrary = (pid: string, o: { type?: 'movie' | 'series'; limit?: number; offset?: number } = {}) =>
  social<FriendLibrary>('GET', withQuery(`/friends/${enc(pid)}/library`, { type: o.type, limit: o.limit, offset: o.offset }));
export const getFriendHistory = (pid: string, limit = 20) => {
  const n = Math.min(50, Math.max(1, Math.floor(limit)));
  return social<{ items: HistoryItem[] }>('GET', withQuery(`/friends/${enc(pid)}/history`, { limit: n }));
};

export const putPresence = (watching?: Watching | null) =>
  social<void>('PUT', '/presence', watching === undefined ? {} : { watching });
export const deletePresence = () => social<void>('DELETE', '/presence');

export const getConversations = () => social<{ conversations: Conversation[] }>('GET', '/conversations');
export const getMessages = (pid: string, o: { before?: number; limit?: number } = {}) =>
  social<{ messages: Message[] }>('GET', withQuery(`/messages/${enc(pid)}`, { before: o.before, limit: o.limit }));
export const sendMessage = (pid: string, body: string, context?: MessageContext) =>
  social<{ message: Message }>('POST', `/messages/${enc(pid)}`, { body, ...(context ? { context } : {}) });
export const markMessagesRead = (pid: string) => social<void>('PUT', `/messages/${enc(pid)}/read`);

export const getNotes = (media: MediaRef) =>
  social<{ notes: Note[] }>('GET', withQuery('/notes', {
    type: media.type, tmdbId: media.tmdbId, season: media.season, episode: media.episode,
  }));
export const postNote = (n: NewNote) =>
  social<{ note: Note }>('POST', '/notes', {
    type: n.type, tmdbId: n.tmdbId, season: n.season, episode: n.episode, pos: n.pos, kind: n.kind, body: n.body,
  });
export const updateNote = (id: string, n: { kind: Note['kind']; body: string }) =>
  social<{ note: Note }>('PATCH', `/notes/${enc(id)}`, { kind: n.kind, body: n.body });
export const deleteNote = (id: string) => social<void>('DELETE', `/notes/${enc(id)}`);
export const getFriendNotes = (pid: string, o: { limit?: number; before?: number } = {}) =>
  social<{ notes: FriendNote[] }>('GET', withQuery(`/friends/${enc(pid)}/notes`, { limit: o.limit, before: o.before }));

export const createLiveTicket = () => social<{ wsPath: string }>('POST', '/live-ticket');
