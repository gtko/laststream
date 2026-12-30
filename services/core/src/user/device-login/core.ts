export const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const CODE_LENGTH = 8;
export const REQUEST_TTL_MS = 10 * 60_000;
export const POLL_INTERVAL_SEC = 2;

export function codeFromBytes(bytes: ArrayLike<number>): string {
  let code = '';
  for (let i = 0; i < CODE_LENGTH; i++) code += CODE_ALPHABET.charAt((bytes[i] ?? 0) % CODE_ALPHABET.length);
  return code;
}

export function normalizeCode(raw: string): string | null {
  const cleaned = raw.toUpperCase().replace(/[\s-]/g, '');
  if (cleaned.length !== CODE_LENGTH) return null;
  for (const ch of cleaned) if (!CODE_ALPHABET.includes(ch)) return null;
  return cleaned;
}

export const formatCode = (code: string): string => `${code.slice(0, 4)}-${code.slice(4)}`;

export interface DeviceLoginRow {
  expiresAt: number;
  accountId: string | null;
}

export type DeviceLoginState = 'pending' | 'approved' | 'expired';

export function stateOf(row: DeviceLoginRow, now: number): DeviceLoginState {
  if (now >= row.expiresAt) return 'expired';
  return row.accountId === null ? 'pending' : 'approved';
}

export function deviceName(label: string | null): string {
  const name = (label ?? '').trim().slice(0, 60);
  return name === '' ? 'Appareil' : name;
}
