import { randomBytes, randomUUID } from 'node:crypto';
import type { SqlDb } from '../user/sql.js';
import { type BetaSignal, canonicalMailbox, isThrowawayDomain, SIGNAL_TTL_DAYS } from './guard.js';

/**
 * Clés d'invitation de la bêta (LAST-1712) : un stock limité de clés, demandées depuis le site (laststream.app/beta/),
 * une par adresse e-mail. Une clé est un lien d'invitation sans parrain (table invites) : elle sert sur l'écran
 * « Rejoindre » de l'app, comme un lien payé. Non utilisée à son échéance, elle retourne dans le stock.
 */

/** Durée de validité d'une clé non activée : 72 h, puis elle retourne dans le stock (règle de gregoire, 2026-12-03). */
export const BETA_KEY_TTL_HOURS = 72;
const TTL_MS = BETA_KEY_TTL_HOURS * 3600 * 1000;
/** Accès offert par une clé activée (compte créé avec elle) : 1 an. */
export const BETA_ACCESS_MONTHS = 12;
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

const EMAIL = /^[^\s@<>()[\]\\,;:"]{1,64}@([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,24}$/;

export interface NormalizedEmail {
  /** Adresse d'envoi (telle que saisie, en minuscules). */
  email: string;
  /** Clé d'unicité : sans « +suffixe », sans points pour Gmail, domaines alias ramenés au principal (voir canonicalMailbox). */
  key: string;
}

/** Adresse valide et acceptée, ou undefined (mal formée, trop longue, domaine jetable ou relais d'alias). */
export function normalizeEmail(raw: unknown): NormalizedEmail | undefined {
  if (typeof raw !== 'string') return undefined;
  const email = raw.trim().toLowerCase();
  if (email.length > 254 || !EMAIL.test(email)) return undefined;
  const at = email.lastIndexOf('@');
  if (isThrowawayDomain(email.slice(at + 1))) return undefined;
  const { local, domain } = canonicalMailbox(email.slice(0, at), email.slice(at + 1));
  if (local === '') return undefined;
  return { email, key: `${local}@${domain}` };
}

/** Taille maximale de la liste d'attente (garde-fou contre le remplissage par un robot). */
const MAX_BETA_WAITLIST = 20000;

export interface BetaStock {
  total: number;
  /** Clés encore disponibles pour un nouveau venu : les places promises à la liste d'attente sont déjà déduites. */
  remaining: number;
  /** Adresses en liste d'attente. */
  waiting: number;
  /** Vrai s'il y a des e-mails à envoyer : clés libres pour la liste d'attente, ou clé attribuée dont l'e-mail n'est pas parti. */
  pending: boolean;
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

function waitingCount(db: SqlDb): number {
  return Number(db.prepare('SELECT COUNT(*) AS n FROM beta_waitlist').get()?.n ?? 0);
}

/** Clés attribuées, encore valables, dont l'e-mail n'est pas (ou plus) marqué comme envoyé. */
const UNSENT = `FROM beta_keys b JOIN invites i ON i.code = b.invite_code
  WHERE b.email_sent_at IS NULL AND i.used_at IS NULL AND i.revoked_at IS NULL AND i.expires_at > ?`;

export function betaStock(db: SqlDb, total: number, now: string): BetaStock {
  const nowMs = Date.parse(now);
  const free = total - issuedCount(db, nowMs);
  const waiting = waitingCount(db);
  const pending = (waiting > 0 && free > 0) || db.prepare(`SELECT 1 AS x ${UNSENT} LIMIT 1`).get(nowMs) !== undefined;
  return { total, remaining: Math.max(0, free - waiting), waiting, pending };
}

export type BetaKeyResult =
  /** Clé à envoyer : nouvelle, ou déjà attribuée et pas encore envoyée récemment. */
  | { status: 'send'; code: string; email: string; fresh: boolean; expiresAt: number }
  /** Clé déjà envoyée il y a peu : rien à renvoyer. */
  | { status: 'recent' }
  /** Cette adresse a déjà créé son compte avec sa clé. */
  | { status: 'used' }
  /** Plus de clé : l'adresse est en liste d'attente, sa clé partira à la prochaine ouverture. */
  | { status: 'waitlisted' }
  /** Plus de clé et liste d'attente pleine. */
  | { status: 'sold_out' }
  /** Un appareil, une connexion ou une empreinte déjà liés à une autre adresse : une clé par personne. */
  | { status: 'duplicate'; kind: BetaSignal['kind'] };

/**
 * Attribue une clé à une adresse (une transaction : le stock ne peut pas être dépassé par deux demandes simultanées).
 * Même adresse, clé encore valable : la même clé est renvoyée. Clé expirée : une nouvelle est tirée s'il reste du stock.
 */
export function requestBetaKey(
  db: SqlDb,
  input: { email: NormalizedEmail; lang: string; total: number; now: string; signals?: readonly BetaSignal[] },
): BetaKeyResult {
  return db.transaction((): BetaKeyResult => {
    const nowMs = Date.parse(input.now);
    const signals = input.signals ?? [];
    db.prepare('DELETE FROM beta_guards WHERE expires_at <= ?').run(nowMs);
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
    // Une personne, une clé : l'appareil, la connexion ou l'empreinte ont déjà servi pour une autre adresse.
    // Contrôlé après le renvoi ci-dessus : redemander l'envoi de sa propre clé reste possible depuis n'importe où.
    const clash = betaGuardClash(db, input.email.key, signals, nowMs);
    if (clash !== undefined) return { status: 'duplicate', kind: clash };
    // Les adresses arrivées avant passent d'abord : une clé libre leur est promise.
    const own = db.prepare('SELECT created_at FROM beta_waitlist WHERE email_key = ?').get(input.email.key);
    const ahead =
      own === undefined
        ? waitingCount(db)
        : Number(db.prepare('SELECT COUNT(*) AS n FROM beta_waitlist WHERE created_at < ? AND email_key <> ?').get(String(own.created_at), input.email.key)?.n ?? 0);
    if (issuedCount(db, nowMs) + ahead >= input.total) {
      if (own === undefined) {
        if (waitingCount(db) >= MAX_BETA_WAITLIST) return { status: 'sold_out' };
        db.prepare('INSERT INTO beta_waitlist (email_key, email, lang, created_at) VALUES (?, ?, ?, ?)').run(input.email.key, input.email.email, input.lang, input.now);
      }
      recordBetaGuards(db, input.email.key, signals, nowMs);
      return { status: 'waitlisted' };
    }
    db.prepare('DELETE FROM beta_waitlist WHERE email_key = ?').run(input.email.key);
    recordBetaGuards(db, input.email.key, signals, nowMs);
    const { code, expiresAt } = issueKey(db, { emailKey: input.email.key, email: input.email.email, lang: input.lang, now: input.now, sentAt: input.now });
    return { status: 'send', code, email: input.email.email, fresh: true, expiresAt };
  });
}

/** Premier signal déjà lié à une autre adresse (et pas encore échu), ou undefined. */
function betaGuardClash(db: SqlDb, emailKey: string, signals: readonly BetaSignal[], nowMs: number): BetaSignal['kind'] | undefined {
  for (const s of signals) {
    const row = db.prepare('SELECT 1 AS x FROM beta_guards WHERE kind = ? AND hash = ? AND email_key <> ? AND expires_at > ? LIMIT 1').get(s.kind, s.hash, emailKey, nowMs);
    if (row !== undefined) return s.kind;
  }
  return undefined;
}

/** Lie les signaux (hachés) d'une demande à son adresse, pour la durée propre à chacun. */
function recordBetaGuards(db: SqlDb, emailKey: string, signals: readonly BetaSignal[], nowMs: number): void {
  for (const s of signals) {
    db.prepare(
      `INSERT INTO beta_guards (kind, hash, email_key, expires_at) VALUES (?, ?, ?, ?)
       ON CONFLICT (kind, hash, email_key) DO UPDATE SET expires_at = excluded.expires_at`,
    ).run(s.kind, s.hash, emailKey, nowMs + SIGNAL_TTL_DAYS[s.kind] * 24 * 3600 * 1000);
  }
}

/** Tire une clé pour une adresse (ou remplace sa clé expirée). `sentAt` null : l'e-mail reste à envoyer. */
function issueKey(db: SqlDb, input: { emailKey: string; email: string; lang: string; now: string; sentAt: string | null }): { code: string; expiresAt: number } {
  const code = generateBetaKey();
  const expiresAt = Date.parse(input.now) + TTL_MS;
  db.prepare('INSERT INTO invites (id, code, inviter_id, created_at, expires_at) VALUES (?, ?, NULL, ?, ?)').run(randomUUID(), code, input.now, expiresAt);
  db.prepare(
    `INSERT INTO beta_keys (email_key, email, invite_code, lang, created_at, email_sent_at) VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT (email_key) DO UPDATE SET email = excluded.email, invite_code = excluded.invite_code, lang = excluded.lang,
       created_at = excluded.created_at, email_sent_at = excluded.email_sent_at`,
  ).run(input.emailKey, input.email, code, input.lang, input.now, input.sentAt);
  return { code, expiresAt };
}

export interface BetaKeyToSend {
  emailKey: string;
  email: string;
  code: string;
  lang: string;
  /** Fin de validité de la clé (ms epoch). */
  expiresAt: number;
}

/**
 * Réouverture : sert la liste d'attente dans l'ordre d'arrivée tant qu'il reste des clés, puis rend au plus `limit` clés
 * dont l'e-mail est à envoyer, marquées comme envoyées (deux passages simultanés n'envoient pas deux fois la même).
 * Un envoi en échec se démarque avec unmarkBetaKeyEmailed et repart au passage suivant.
 */
export function takeBetaKeysToSend(db: SqlDb, input: { total: number; now: string; limit: number }): BetaKeyToSend[] {
  return db.transaction((): BetaKeyToSend[] => {
    const nowMs = Date.parse(input.now);
    const free = Math.min(input.limit, input.total - issuedCount(db, nowMs));
    if (free > 0) {
      const rows = db.prepare('SELECT email_key, email, lang FROM beta_waitlist ORDER BY created_at, email_key LIMIT ?').all(free);
      for (const row of rows) {
        issueKey(db, { emailKey: String(row.email_key), email: String(row.email), lang: String(row.lang), now: input.now, sentAt: null });
        db.prepare('DELETE FROM beta_waitlist WHERE email_key = ?').run(String(row.email_key));
      }
    }
    const out = db
      .prepare(`SELECT b.email_key, b.email, b.invite_code, b.lang, i.expires_at ${UNSENT} ORDER BY b.created_at, b.email_key LIMIT ?`)
      .all(nowMs, input.limit)
      .map((row) => ({ emailKey: String(row.email_key), email: String(row.email), code: String(row.invite_code), lang: String(row.lang), expiresAt: Number(row.expires_at) }));
    for (const k of out) db.prepare('UPDATE beta_keys SET email_sent_at = ? WHERE email_key = ?').run(input.now, k.emailKey);
    return out;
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
