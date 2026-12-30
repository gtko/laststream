import { emitSocialEvent, type SocialEventHandler } from './social-v2-events.js';
import type { Handle } from './social-v2-store.js';

export type ActivityKind = 'started' | 'finished' | 'rated' | 'noted' | 'favorited' | 'listed';

interface ActivityMedia {
  type: 'movie' | 'series';
  tmdbId: number;
  title: string;
  poster?: string;
  season?: number;
  episode?: number;
}

export interface ActivityItem {
  id: string;
  pid: string;
  handle: Handle;
  avatarColor: string;
  avatar?: string;
  kind: ActivityKind;
  media: ActivityMedia;
  rating?: number;
  at: number;
}

export interface ActivityOptions {
  rating?: number;
  title?: string;
  poster?: string;
}

export function utcDay(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

export function isActivityRating(value: number): boolean {
  return Number.isFinite(value) && value >= 0.5 && value <= 5 && Number.isInteger(value * 2);
}

export interface ProgressState {
  positionSec: number;
  finished: boolean;
}

export function progressActivityKinds(before: ProgressState | undefined, after: ProgressState): ActivityKind[] {
  const kinds: ActivityKind[] = [];
  if ((before === undefined || before.positionSec <= 0) && after.positionSec > 0) kinds.push('started');
  if (after.finished && !(before?.finished ?? false)) kinds.push('finished');
  return kinds;
}

export function heatmapBuckets(positions: readonly number[], duration: number, buckets: number): number[] {
  const counts = Array.from({ length: buckets }, () => 0);
  for (const pos of positions) {
    const index = duration > 0 ? Math.min(buckets - 1, Math.max(0, Math.floor((pos / duration) * buckets))) : 0;
    counts[index] = (counts[index] ?? 0) + 1;
  }
  return counts;
}

export function peerPidsFilter(column: string, viewerPid: string): { sql: string; params: string[] } {
  return {
    sql: `${column} IN (
            SELECT CASE WHEN f.low_pid = ? THEN f.high_pid ELSE f.low_pid END FROM profile_friendships f
             WHERE f.status = 'accepted' AND (f.low_pid = ? OR f.high_pid = ?)
            UNION
            SELECT h.pid FROM profiles h
             WHERE h.account_id = (SELECT me.account_id FROM profiles me WHERE me.pid = ?) AND h.pid <> ? AND h.is_kid = 0 AND h.pid IS NOT NULL)`,
    params: [viewerPid, viewerPid, viewerPid, viewerPid, viewerPid],
  };
}

export function activityAudienceFilter(viewerPid: string): { sql: string; params: string[] } {
  const peers = peerPidsFilter('a.pid', viewerPid);
  const visibility = `COALESCE((SELECT CASE WHEN json_valid(sp.prefs) THEN json_extract(sp.prefs, '$.activityVisibility') END FROM social_prefs sp WHERE sp.profile_pid = a.pid), 'friends')`;
  const sql = `${peers.sql} AND COALESCE(pr.status, 'online') <> 'invisible'
            AND NOT EXISTS (SELECT 1 FROM profile_relations muted WHERE muted.owner_pid = ? AND muted.target_pid = a.pid AND muted.muted = 1)
            AND (
              a.pid IN (SELECT h.pid FROM profiles h WHERE h.account_id = (SELECT me.account_id FROM profiles me WHERE me.pid = ?) AND h.pid <> ?)
              OR (
                ${visibility} NOT IN ('favorites', 'nobody')
                OR (${visibility} = 'favorites' AND EXISTS (SELECT 1 FROM profile_relations fav WHERE fav.owner_pid = a.pid AND fav.target_pid = ? AND fav.favorite = 1))
              ) AND NOT EXISTS (SELECT 1 FROM profile_relations hide WHERE hide.owner_pid = ? AND hide.target_pid = a.pid AND hide.hide_activity = 1)
            )`;
  return { sql, params: [...peers.params, viewerPid, viewerPid, viewerPid, viewerPid, viewerPid] };
}

export async function announceActivity(
  handler: SocialEventHandler | undefined,
  social: { activityLiveAudience(item: ActivityItem): Promise<string[]> },
  item: ActivityItem,
): Promise<void> {
  if (handler === undefined || item.kind !== 'started') return;
  emitSocialEvent(handler, await social.activityLiveAudience(item), { t: 'activity', item });
}
