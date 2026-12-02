import { randomBytes, randomUUID } from 'node:crypto';
import type { SqlDb } from '../user/sql.js';

/**
 * Clés d'invitation de la bêta (LAST-1712) : un stock limité de clés, demandées depuis le site (laststream.app/beta/),
 * une par adresse e-mail. Une clé est un lien d'invitation sans parrain (table invites) : elle sert sur l'écran
 * « Rejoindre » de l'app, comme un lien payé. Non utilisée à son échéance, elle retourne dans le stock.
 */

/** Durée de validité d'une clé non utilisée : 1 an. */
export const BETA_KEY_TTL_DAYS = 365;
const TTL_MS = BETA_KEY_TTL_DAYS * 24 * 3600 * 1000;
/** Délai minimal entre deux envois de la même clé (une adresse ne peut pas être inondée). */
const RESEND_AFTER_MS = 10 * 60 * 1000;

/** Alphabet sans caractères ambigus (ni 0/O, ni 1/I/L, ni U). */
const ALPHABET = '23456789ABCDEFGHJKMNPQRSTVWXYZ';
/** Forme d'une clé : LS-XXXX-XXXX-XXXX. */
const BETA_KEY = /^LS(-[2-9A-HJKMNP-TV-Z]{4}){3}$/;
const BETA_KEY_LOOSE = /^ls(-[0-9a-z]{4}){3}$/i;

/** Clé au hasard (12 caractères tirés sans biais, environ 59 bits). */
export function generateBetaKey(): string {
  const chars: string[] = [];
  while (chars.length < 12) {
    for (const byte of randomBytes(16)) {
      // 240 = plus grand multiple de 30 sous 256 : rejet au-delà, pour un tirage uniforme.
      if (byte < 240 && chars.length < 12) chars.push(ALPHABET.charAt(byte % ALPHABET.length));
    }
  }
  const s = chars.join('');
  return `LS-${s.slice(0, 4)}-${s.slice(4, 8)}-${s.slice(8, 12)}`;
}

/** Une clé bêta saisie à la main en minuscules est remise en majuscules ; tout autre code est rendu tel quel. */
export function canonicalInviteCode(code: string): string {
  return BETA_KEY_LOOSE.test(code) ? code.toUpperCase() : code;
}

/** Domaines d'adresses jetables les plus courants : une clé par personne, pas par boîte temporaire. */
const DISPOSABLE = new Set([
  '10minutemail.com', '10minutemail.net', 'guerrillamail.com', 'guerrillamail.net', 'guerrillamail.org', 'sharklasers.com', 'grr.la',
  'mailinator.com', 'mailinator.net', 'maildrop.cc', 'yopmail.com', 'yopmail.fr', 'yopmail.net', 'tempmail.com', 'temp-mail.org',
  'temp-mail.io', 'tempmail.net', 'tempmailo.com', 'throwawaymail.com', 'trashmail.com', 'trashmail.net', 'getnada.com', 'nada.email',
  'dispostable.com', 'fakeinbox.com', 'mailnesia.com', 'mintemail.com', 'mohmal.com', 'emailondeck.com', 'moakt.com', 'tmpmail.org',
  'tmpmail.net', 'spamgourmet.com', 'mytemp.email', 'burnermail.io', 'mailcatch.com', 'inboxkitten.com', 'tempr.email', 'discard.email',
  'jetable.org', 'mail-temporaire.fr', 'tempinbox.com', 'emailfake.com', 'crazymailing.com', 'tmail.ws', 'harakirimail.com',
]);

const EMAIL = /^[^\s@<>()[\]\\,;:"]{1,64}@([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,24}$/;

export interface NormalizedEmail {
  /** Adresse d'envoi (telle que saisie, en minuscules). */
  email: string;
  /** Clé d'unicité : sans « +suffixe », sans points pour Gmail. Deux écritures de la même boîte donnent la même clé. */
  key: string;
}

/** Adresse valide et acceptée, ou undefined (mal formée, trop longue, domaine jetable). */
export function normalizeEmail(raw: unknown): NormalizedEmail | undefined {
  if (typeof raw !== 'string') return undefined;
  const email = raw.trim().toLowerCase();
  if (email.length > 254 || !EMAIL.test(email)) return undefined;
  const at = email.lastIndexOf('@');
  let local = email.slice(0, at);
  let domain = email.slice(at + 1);
  if (DISPOSABLE.has(domain)) return undefined;
  const plus = local.indexOf('+');
  if (plus >= 0) local = local.slice(0, plus);
  if (domain === 'googlemail.com') domain = 'gmail.com';
  if (domain === 'gmail.com') local = local.replaceAll('.', '');
  if (local === '') return undefined;
  return { email, key: `${local}@${domain}` };
}

export interface BetaStock {
  total: number;
  /** Clés encore disponibles (jamais négatif, même si le stock a été réduit après coup). */
  remaining: number;
}

/** Clés qui comptent dans le stock : utilisées, ou encore valables. Une clé expirée ou révoquée est rendue au stock. */
function issuedCount(db: SqlDb, nowMs: number): number {
  const row = db
    .prepare(
      `SELECT COUNT(*) AS n FROM beta_keys b JOIN invites i ON i.code = b.invite_code
       WHERE i.used_at IS NOT NULL OR (i.revoked_at IS NULL AND (i.expires_at IS NULL OR i.expires_at > ?))`,
    )
    .get(nowMs);
  return Number(row?.n ?? 0);
}

export function betaStock(db: SqlDb, total: number, now: string): BetaStock {
  return { total, remaining: Math.max(0, total - issuedCount(db, Date.parse(now))) };
}

export type BetaKeyResult =
  /** Clé à envoyer : nouvelle, ou déjà attribuée et pas encore envoyée récemment. */
  | { status: 'send'; code: string; email: string; fresh: boolean; expiresAt: number }
  /** Clé déjà envoyée il y a peu : rien à renvoyer. */
  | { status: 'recent' }
  /** Cette adresse a déjà créé son compte avec sa clé. */
  | { status: 'used' }
  | { status: 'sold_out' };

/**
 * Attribue une clé à une adresse (une transaction : le stock ne peut pas être dépassé par deux demandes simultanées).
 * Même adresse, clé encore valable : la même clé est renvoyée. Clé expirée : une nouvelle est tirée s'il reste du stock.
 */
export function requestBetaKey(db: SqlDb, input: { email: NormalizedEmail; lang: string; total: number; now: string }): BetaKeyResult {
  return db.transaction((): BetaKeyResult => {
    const nowMs = Date.parse(input.now);
    const row = db
      .prepare(
        `SELECT b.invite_code, b.email, b.email_sent_at, i.used_at, i.revoked_at, i.expires_at
         FROM beta_keys b LEFT JOIN invites i ON i.code = b.invite_code WHERE b.email_key = ?`,
      )
      .get(input.email.key);
    if (row !== undefined) {
      if (row.used_at != null) return { status: 'used' };
      const expiresAt = row.expires_at == null ? null : Number(row.expires_at);
      const alive = row.invite_code != null && row.revoked_at == null && expiresAt !== null && expiresAt > nowMs;
      if (alive && expiresAt !== null) {
        const sentAt = typeof row.email_sent_at === 'string' ? Date.parse(row.email_sent_at) : Number.NaN;
        if (!Number.isNaN(sentAt) && nowMs - sentAt < RESEND_AFTER_MS) return { status: 'recent' };
        db.prepare('UPDATE beta_keys SET email = ?, lang = ?, email_sent_at = ? WHERE email_key = ?').run(input.email.email, input.lang, input.now, input.email.key);
        return { status: 'send', code: String(row.invite_code), email: input.email.email, fresh: false, expiresAt };
      }
    }
    if (issuedCount(db, nowMs) >= input.total) return { status: 'sold_out' };
    const code = generateBetaKey();
    const expiresAt = nowMs + TTL_MS;
    db.prepare('INSERT INTO invites (id, code, inviter_id, created_at, expires_at) VALUES (?, ?, NULL, ?, ?)').run(randomUUID(), code, input.now, expiresAt);
    db.prepare(
      `INSERT INTO beta_keys (email_key, email, invite_code, lang, created_at, email_sent_at) VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT (email_key) DO UPDATE SET email = excluded.email, invite_code = excluded.invite_code, lang = excluded.lang,
         created_at = excluded.created_at, email_sent_at = excluded.email_sent_at`,
    ).run(input.email.key, input.email.email, code, input.lang, input.now, input.now);
    return { status: 'send', code, email: input.email.email, fresh: true, expiresAt };
  });
}

/** L'e-mail n'est pas parti : la prochaine demande de cette adresse le renverra tout de suite. */
export function unmarkBetaKeyEmailed(db: SqlDb, emailKey: string): void {
  db.prepare('UPDATE beta_keys SET email_sent_at = NULL WHERE email_key = ?').run(emailKey);
}

/** Vrai si ce code d'invitation est une clé bêta (inscription permise même liens de parrainage fermés). */
export function isBetaKey(db: SqlDb, code: string): boolean {
  return BETA_KEY.test(code) && db.prepare('SELECT 1 AS x FROM beta_keys WHERE invite_code = ?').get(code) !== undefined;
}
