/**
 * Téléphone télécommande (LAST-1690) : protocole entre l'écran (TV, app ordinateur) et les téléphones qui le pilotent.
 *
 * Un appairage = un Durable Object `RemoteRoom`. L'écran l'ouvre (POST /remote/pair, compte connecté), puis affiche un QR code
 * qui porte l'identifiant de l'appairage et une clé à usage unique (5 min). Le téléphone échange cette clé contre un jeton
 * (POST /remote/:id/claim, sans compte : la clé prouve qu'il voit l'écran), puis ouvre la WebSocket. Le serveur ne fait que
 * relayer : commandes du téléphone vers l'écran, état de lecture de l'écran vers les téléphones. Les commandes sont
 * vérifiées ici (liste fermée, champs bornés) puis réécrites : rien d'autre n'atteint l'écran.
 *
 * Module pur, sans dépendance de plateforme : testé sous Node.
 */

/** Identifiant d'appairage (base64url, 16 octets aléatoires). */
export const PAIR_ID = /^[A-Za-z0-9_-]{22}$/;
/** Chemin de la mise à niveau WebSocket : /remote/<id>/ws. */
export const REMOTE_WS_PATH = /^\/remote\/([A-Za-z0-9_-]{22})\/ws$/;
/** Jeton (écran ou téléphone) et clé du QR code : base64url, 32 octets (jeton) ou 16 octets (clé). */
export const TOKEN = /^[A-Za-z0-9_-]{43}$/;
export const PAIR_KEY = /^[A-Za-z0-9_-]{22}$/;

/** Durée de validité de la clé affichée dans le QR code. */
export const ARM_TTL_MS = 5 * 60_000;
/** Un téléphone qui n'a rien fait depuis 12 h doit scanner à nouveau. */
export const REMOTE_IDLE_MS = 12 * 3_600_000;
/** Un écran absent depuis 30 jours : l'appairage est effacé. */
export const SCREEN_IDLE_MS = 30 * 24 * 3_600_000;
/** Téléphones appairés au même écran, au plus. */
export const MAX_REMOTES = 4;
/** Trame WebSocket la plus longue acceptée (état de lecture compris). */
export const MAX_FRAME_CHARS = 16_000;
/** Nom d'un téléphone (« iPhone », « Pixel 8 »…), au plus. */
const NAME_MAX = 40;

/** Codes de fermeture lus par l'application. */
export const REMOTE_CLOSE = {
  /** Jeton inconnu ou expiré : il faut scanner à nouveau. */
  unauthorized: 4001,
  /** Téléphone déconnecté depuis l'écran. */
  revoked: 4003,
  /** Trop de trames. */
  flood: 4008,
  /** Un autre écran (ou le même rechargé) a pris la place. */
  replaced: 4009,
  /** Appairage effacé. */
  ended: 4010,
} as const;

type NavDir = 'up' | 'down' | 'left' | 'right';

/** Commande d'un téléphone, telle qu'elle parvient à l'écran. */
export type RemoteCommand =
  | { a: 'nav'; d: NavDir }
  | { a: 'ok' }
  | { a: 'back' }
  | { a: 'home' }
  | { a: 'search'; q: string }
  | { a: 'play' }
  | { a: 'pause' }
  | { a: 'toggle' }
  | { a: 'seek'; by: number }
  | { a: 'seekTo'; t: number }
  | { a: 'vol'; v: number }
  | { a: 'mute'; on: boolean }
  | { a: 'audio'; id: string }
  | { a: 'sub'; id: string | null }
  | { a: 'next' }
  | { a: 'skip' }
  | { a: 'stop' }
  // Parcourir depuis le téléphone : l'écran répond par une trame « data » adressée à ce téléphone seul. `r` numérote la
  // demande (le téléphone ignore une réponse périmée).
  | { a: 'browse'; r: number }
  | { a: 'find'; q: string; r: number }
  | { a: 'detail'; key: string; r: number }
  | { a: 'open'; key: string; play: boolean }
  // Saisie au clavier du téléphone : l'écran demande un texte (champ focalisé, publié dans son état sous `input`, numéroté
  // `n`) ; le téléphone renvoie tout le texte à chaque frappe, `go` valide (comme Entrée sur l'écran).
  | { a: 'text'; v: string; n: number; go: boolean };

const SIMPLE = new Set(['ok', 'back', 'home', 'play', 'pause', 'toggle', 'next', 'skip', 'stop']);
const DIRS = new Set(['up', 'down', 'left', 'right']);
const SEARCH_MAX = 200;
/** Texte saisi au téléphone pour un champ de l'écran (une adresse d'extension peut être longue). */
export const TEXT_MAX = 2_000;
const TRACK_ID_MAX = 100;
/** Clé d'un titre du catalogue : `movie:603`, `tv:1399`. */
const TITLE_KEY = /^(movie|tv):\d{1,9}$/;

const finite = (v: unknown, min: number, max: number): number | undefined =>
  typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max ? v : undefined;

/** Texte sans caractère de contrôle ni invisible, borné. */
function cleanText(value: unknown, max: number): string | undefined {
  if (typeof value !== 'string') return undefined;
  const text = [...value.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, ' ')].slice(0, max).join('');
  return text;
}

/** Commande valide réécrite (seuls les champs connus), ou undefined. */
export function parseCommand(input: unknown): RemoteCommand | undefined {
  if (typeof input !== 'object' || input === null) return undefined;
  const c = input as Record<string, unknown>;
  const a = c.a;
  if (typeof a !== 'string') return undefined;
  if (SIMPLE.has(a)) return { a } as RemoteCommand;
  switch (a) {
    case 'nav':
      return typeof c.d === 'string' && DIRS.has(c.d) ? { a, d: c.d as NavDir } : undefined;
    case 'search': {
      const q = cleanText(c.q, SEARCH_MAX);
      return q === undefined ? undefined : { a, q };
    }
    case 'seek': {
      const by = finite(c.by, -3_600, 3_600);
      return by === undefined ? undefined : { a, by };
    }
    case 'seekTo': {
      const t = finite(c.t, 0, 1_000_000);
      return t === undefined ? undefined : { a, t };
    }
    case 'vol': {
      const v = finite(c.v, 0, 1);
      return v === undefined ? undefined : { a, v };
    }
    case 'mute':
      return typeof c.on === 'boolean' ? { a, on: c.on } : undefined;
    case 'audio':
      return typeof c.id === 'string' && c.id.length > 0 && c.id.length <= TRACK_ID_MAX ? { a, id: c.id } : undefined;
    case 'sub':
      if (c.id === null) return { a, id: null };
      return typeof c.id === 'string' && c.id.length > 0 && c.id.length <= TRACK_ID_MAX ? { a, id: c.id } : undefined;
    case 'text':
      return parseTextCommand(c);
    default:
      return parseBrowseCommand(a, c);
  }
}

/** Saisie au téléphone : texte propre et borné, numéro de la demande de l'écran. */
function parseTextCommand(c: Record<string, unknown>): RemoteCommand | undefined {
  const v = cleanText(c.v, TEXT_MAX);
  const n = finite(c.n, 0, 1_000_000_000);
  return v === undefined || n === undefined ? undefined : { a: 'text', v, n, go: c.go === true };
}

/** Commandes « Parcourir » (accueil, recherche, détail, ouvrir sur l'écran). */
function parseBrowseCommand(a: string, c: Record<string, unknown>): RemoteCommand | undefined {
  const r = finite(c.r, 0, 1_000_000_000);
  const key = typeof c.key === 'string' && TITLE_KEY.test(c.key) ? c.key : undefined;
  switch (a) {
    case 'browse':
      return r === undefined ? undefined : { a, r };
    case 'find': {
      const q = cleanText(c.q, SEARCH_MAX);
      return q === undefined || r === undefined ? undefined : { a, q, r };
    }
    case 'detail':
      return key === undefined || r === undefined ? undefined : { a, key, r };
    case 'open':
      return key === undefined ? undefined : { a, key, play: c.play === true };
    default:
      return undefined;
  }
}

/** Nom d'un téléphone : texte propre, non vide, sinon « Téléphone ». */
export function cleanName(value: unknown): string {
  const text = cleanText(value, NAME_MAX)?.trim().replace(/\s+/g, ' ') ?? '';
  return text === '' ? 'Téléphone' : text;
}

/** Trame d'un écran. */
export type ScreenMessage = { t: 'arm' } | { t: 'state'; s: Record<string, unknown> } | { t: 'data'; rid: string; d: Record<string, unknown> } | { t: 'revoke'; rid: string } | { t: 'revokeAll' } | { t: 'ping' };
/** Trame d'un téléphone. */
export type PhoneMessage = { t: 'cmd'; c: RemoteCommand } | { t: 'ping' };

function parseFrame(raw: string): Record<string, unknown> | undefined {
  if (raw.length > MAX_FRAME_CHARS) return undefined;
  try {
    const value: unknown = JSON.parse(raw);
    return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined;
  } catch {
    return undefined;
  }
}

/** Réponse à une demande « Parcourir » : relayée au seul téléphone qui l'a faite. */
function parseData(m: Record<string, unknown>): ScreenMessage | undefined {
  const ok = typeof m.rid === 'string' && m.rid.length > 0 && m.rid.length <= 64 && typeof m.d === 'object' && m.d !== null && !Array.isArray(m.d);
  return ok ? { t: 'data', rid: m.rid as string, d: m.d as Record<string, unknown> } : undefined;
}

export function parseScreenMessage(raw: string): ScreenMessage | undefined {
  const m = parseFrame(raw);
  if (m === undefined) return undefined;
  switch (m.t) {
    case 'arm':
    case 'revokeAll':
    case 'ping':
      return { t: m.t };
    case 'state':
      return typeof m.s === 'object' && m.s !== null && !Array.isArray(m.s) ? { t: 'state', s: m.s as Record<string, unknown> } : undefined;
    case 'revoke':
      return typeof m.rid === 'string' && m.rid.length <= 64 ? { t: 'revoke', rid: m.rid } : undefined;
    case 'data':
      return parseData(m);
    default:
      return undefined;
  }
}

export function parsePhoneMessage(raw: string): PhoneMessage | undefined {
  const m = parseFrame(raw);
  if (m === undefined) return undefined;
  if (m.t === 'ping') return { t: 'ping' };
  if (m.t !== 'cmd') return undefined;
  const c = parseCommand(m.c);
  return c === undefined ? undefined : { t: 'cmd', c };
}
