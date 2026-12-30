import type { EveningEvent, PartyInviteSender } from '@laststream/protocol/social';
import type { ActivityItem } from './social-v2-activity.js';
import type { FriendRequestView, FriendView, MediaRef, MessageView, NoteView, PollView, ReactionView } from './social-v2-store.js';

export type SocialEvent =
  | { t: 'request'; request: FriendRequestView }
  | { t: 'friend'; friend: FriendView }
  | { t: 'unfriend'; pid: string }
  | { t: 'presence'; friend: FriendView }
  | { t: 'message'; message: MessageView }
  | { t: 'read'; pid: string; at: number }
  | { t: 'note'; media: MediaRef; note: NoteView }
  | { t: 'note_removed'; media: MediaRef; id: string }
  | { t: 'list'; listId: string }
  | { t: 'reaction'; conv: string; id: string; reactions: ReactionView[] }
  | { t: 'poll'; conv: string; poll: PollView }
  | { t: 'typing'; conv: string; pid: string }
  | { t: 'join_request'; from: FriendView }
  | { t: 'join_answer'; pid: string; accept: boolean; partyId?: string }
  | { t: 'party_invite'; from: PartyInviteSender; partyId: string; title: string }
  | { t: 'evening'; event: EveningEvent }
  | { t: 'activity'; item: ActivityItem }
  | { t: 'progress'; item: OwnProgressView }
  | { t: 'continue_hidden'; type: 'movie' | 'series'; tmdbId: number };

export interface OwnProgressView {
  type: 'movie' | 'series';
  tmdbId: number;
  season: number | null;
  episode: number | null;
  positionSec: number;
  durationSec: number;
  updatedAt: string;
  finished: boolean;
}

export type SocialEventHandler = (profilePids: readonly string[], event: SocialEvent) => void;

export function emitSocialEvent(handler: SocialEventHandler | undefined, profilePids: readonly string[], event: SocialEvent): void {
  if (handler === undefined || profilePids.length === 0) return;
  try {
    handler(profilePids, event);
  } catch {
  }
}
