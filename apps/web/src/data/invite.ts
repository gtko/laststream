import { call } from './userApi';

const CODE_RE = /^[A-Za-z0-9_-]{4,64}$/;

export function normalizeInviteCode(raw: string): string {
  const text = raw.trim();
  if (/^ls(-[0-9a-z]{4}){3}$/i.test(text)) return text.toUpperCase();
  if (CODE_RE.test(text)) return text;
  const m = /[?&]invite=([A-Za-z0-9_-]{4,64})/.exec(text) ?? /#\/join\/([A-Za-z0-9_-]{4,64})/.exec(text);
  return m?.[1] ?? '';
}

export function parseInviteCode(search: string, hash: string): string {
  const m = /^#\/join\/([A-Za-z0-9_-]{4,64})\/?$/.exec(hash);
  if (m?.[1]) return m[1];
  const q = new URLSearchParams(search).get('invite');
  return q && CODE_RE.test(q) ? q : '';
}

export function inviteLink(base: string, code: string): string {
  return base.replace(/\/+$/, '') + '/?invite=' + encodeURIComponent(code);
}

export function withoutInvite(search: string, hash: string): { search: string; hash: string } {
  const q = new URLSearchParams(search);
  q.delete('invite');
  const qs = q.toString();
  return { search: qs ? '?' + qs : '', hash: hash.startsWith('#/join/') ? '' : hash };
}

type InviteReason = 'expired' | 'used' | 'revoked' | 'unknown';
interface InvitePick { id: string; type: string; name: string; poster?: string | null; background?: string | null }
interface InviteInviter { name: string; handle: string | null; avatar: string | null }
interface InviteCheck {
  valid: boolean;
  reason?: InviteReason;
  inviter?: InviteInviter | null;
  message?: string | null;
  picks?: InvitePick[] | null;
  expiresAt?: string | null;
  number?: number | null;
}

export const checkInviteTicket = (code: string) =>
  call<InviteCheck>('/invites/check?code=' + encodeURIComponent(code), { anonymous: true });
