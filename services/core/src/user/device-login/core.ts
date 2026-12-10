/**
 * Connexion d'un appareil par QR code (façon Steam) : la TV, ou tout appareil sans clavier pratique, affiche un code ;
 * un téléphone déjà connecté le valide, et l'appareil reçoit sa propre session. Cœur pur : ni horloge, ni hasard (les
 * octets aléatoires et l'heure arrivent en paramètre).
 */

/** Alphabet du code : 32 signes, sans 0/O ni 1/I (faciles à confondre). 256 est un multiple de 32 : tirage sans biais. */
export const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
/** Longueur du code (8 signes de 5 bits : 40 bits, valable quelques minutes, essais limités par IP). */
export const CODE_LENGTH = 8;
/** Durée de vie d'une demande : le QR code est renouvelé par l'appareil au-delà. */
export const REQUEST_TTL_MS = 10 * 60_000;
/** Intervalle conseillé entre deux interrogations de l'appareil. */
export const POLL_INTERVAL_SEC = 2;

/** Code tiré de `bytes` (au moins CODE_LENGTH octets aléatoires). */
export function codeFromBytes(bytes: ArrayLike<number>): string {
  let code = '';
  for (let i = 0; i < CODE_LENGTH; i++) code += CODE_ALPHABET.charAt((bytes[i] ?? 0) % CODE_ALPHABET.length);
  return code;
}

/** Code saisi ou lu (minuscules, tiret, espaces) ramené à sa forme canonique, ou null s'il ne peut pas en être un. */
export function normalizeCode(raw: string): string | null {
  const cleaned = raw.toUpperCase().replace(/[\s-]/g, '');
  if (cleaned.length !== CODE_LENGTH) return null;
  for (const ch of cleaned) if (!CODE_ALPHABET.includes(ch)) return null;
  return cleaned;
}

/** Code affiché en deux blocs de quatre (« ABCD-EFGH »). */
export const formatCode = (code: string): string => `${code.slice(0, 4)}-${code.slice(4)}`;

/** Demande telle que la base la garde. */
export interface DeviceLoginRow {
  expiresAt: number;
  /** Compte qui a validé, ou null tant que personne ne l'a fait. */
  accountId: string | null;
}

export type DeviceLoginState = 'pending' | 'approved' | 'expired';

/** État d'une demande à l'instant `now`. Une demande validée reste récupérable jusqu'à son échéance. */
export function stateOf(row: DeviceLoginRow, now: number): DeviceLoginState {
  if (now >= row.expiresAt) return 'expired';
  return row.accountId === null ? 'pending' : 'approved';
}

/** Libellé court de l'appareil montré au téléphone (« Android · Chrome »), borné ; « Appareil » à défaut. */
export function deviceName(label: string | null): string {
  const name = (label ?? '').trim().slice(0, 60);
  return name === '' ? 'Appareil' : name;
}
