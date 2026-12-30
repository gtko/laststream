import { t as tr } from '../i18n';
export interface JoinRoute {
  roomId: string;
  token: string;
}

const PSEUDO_MAX = 32;
const TOKEN_MIN = 8;
const TOKEN_MAX = 512;

export function parseJoinHash(hash: string): JoinRoute | null {
  const m = /^#\/party\/join\/([A-Za-z0-9_-]{1,64})\?t=([^&#\s]{8,700})$/.exec(hash);
  if (!m) return null;
  const [, roomId = '', raw = ''] = m;
  let token: string;
  try {
    token = decodeURIComponent(raw);
  } catch {
    return null;
  }
  return token.length >= TOKEN_MIN && token.length <= TOKEN_MAX ? { roomId, token } : null;
}

export function joinRouteOf(hash: string, hasSession: (roomId: string) => boolean = (id) => loadGuestSession(id) !== null): JoinRoute | null {
  const full = parseJoinHash(hash);
  if (full) return full;
  const roomId = /^#\/party\/join\/([A-Za-z0-9_-]{1,64})$/.exec(hash)?.[1];
  return roomId && hasSession(roomId) ? { roomId, token: '' } : null;
}

export function hashWithoutToken(hash: string): string {
  return hash.replace(/\?t=[^&#\s]*/, '');
}

export function joinLinkOf(base: string, roomId: string, token: string): string {
  return base.replace(/\/+$/, '') + '/#/party/join/' + encodeURIComponent(roomId) + '?t=' + encodeURIComponent(token);
}

export function cleanPseudo(raw: string): string | null {
  const t = raw.normalize('NFC').trim();
  if (!t || t.length > PSEUDO_MAX || /[\u0000-\u001f\u007f]/.test(t)) return null;
  return t;
}

export function guestWsPath(roomId: string, token: string, name: string): string {
  return '/party/' + encodeURIComponent(roomId) + '/ws?t=' + encodeURIComponent(token) + '&name=' + encodeURIComponent(name);
}

export function refusedText(): string {
  return tr('Le salon n’a pas accepté la connexion : lien expiré ou remplacé, salon complet, ou pseudo déjà pris.');
}

export function endReasonText(reason: string): string {
  switch (reason) {
    case 'replaced': return tr('Connexion reprise depuis un autre appareil.');
    case 'expired': return tr('Lien expiré ou invalide : demande une nouvelle invitation à l’hôte.');
    case 'banned': return tr('Tu ne peux pas rejoindre ce salon.');
    case 'kicked': return tr('Tu as été exclu du salon.');
    case 'name_taken': return tr('Ce pseudo est déjà pris dans le salon : choisis-en un autre.');
    case 'name_changed': return tr('Cette invitation est liée à un autre pseudo : rejoins avec le pseudo d’origine.');
    case 'full': return tr('Le salon est complet.');
    case 'ended': return tr('Le salon est terminé.');
    default: return tr('Connexion au salon perdue.');
  }
}

export function relayErrorText(code: string): string {
  switch (code) {
    case 'timeout': return tr('L’hôte ne répond pas : sa lecture doit être en cours.');
    case 'unavailable': return tr('Connexion à l’hôte impossible (réseau bloqué ?).');
    case 'source': return tr('L’hôte n’arrive pas à lire le fichier pour le moment.');
    case 'unshareable': return tr('Ce lien ne peut pas être partagé depuis le navigateur de l’hôte.');
    case 'busy': return tr('L’hôte est très sollicité : nouvel essai en cours.');
    case 'closed': return tr('La liaison avec l’hôte a été coupée.');
    case 'protocol': return tr('Réponse inattendue de l’hôte.');
    default: return tr('Lecture partagée impossible sur cet appareil.');
  }
}

export function hostLostText(): string {
  return tr('La liaison avec l’hôte est coupée. L’hôte doit rester en lecture.');
}

export function waitingHostText(): string {
  return tr('En attente de l’hôte : la lecture partagée démarre quand il lit le titre.');
}

export function directLinkText(): string {
  return tr('La liaison directe avec l’hôte n’aboutit pas (réseau ou pare-feu) : nouvel essai en cours.');
}

export function hostNotSharingText(): string {
  return tr('L’hôte ne partage pas sa lecture : sa source ne peut peut-être pas être envoyée par lien (torrent ou lien protégé). Nouvel essai en cours.');
}

export function leftText(): string {
  return tr('Tu as quitté le salon.');
}

export interface GuestSession {
  sessionToken: string;
  name: string;
  expiresAt: string;
  avatar?: string;
}

const SESSION_KEY = 'ls.party.guest.';

function tabStorage(): Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null {
  try {
    return globalThis.sessionStorage ?? null;
  } catch {
    return null;
  }
}

export function saveGuestSession(roomId: string, session: GuestSession, storage = tabStorage()): void {
  try {
    storage?.setItem(SESSION_KEY + roomId, JSON.stringify(session));
  } catch {
  }
}

export function loadGuestSession(roomId: string, now = Date.now(), storage = tabStorage()): GuestSession | null {
  try {
    const raw = storage?.getItem(SESSION_KEY + roomId);
    if (!raw) return null;
    const value = JSON.parse(raw) as Partial<GuestSession> | null;
    const valid =
      value !== null && typeof value === 'object' &&
      typeof value.sessionToken === 'string' && value.sessionToken.length >= TOKEN_MIN && value.sessionToken.length <= TOKEN_MAX &&
      typeof value.name === 'string' && cleanPseudo(value.name) !== null &&
      typeof value.expiresAt === 'string' && Date.parse(value.expiresAt) > now;
    if (valid) {
      const avatar = typeof value.avatar === 'string' && value.avatar.length <= 101 ? { avatar: value.avatar } : {};
      return { sessionToken: value.sessionToken as string, name: value.name as string, expiresAt: value.expiresAt as string, ...avatar };
    }
    storage?.removeItem(SESSION_KEY + roomId);
  } catch {
  }
  return null;
}

export function clearGuestSession(roomId: string, storage = tabStorage()): void {
  try {
    storage?.removeItem(SESSION_KEY + roomId);
  } catch {
  }
}

export function entryErrorText(code: string): string {
  switch (code) {
    case 'invite_revoked': return tr('Ce lien a été remplacé : demande le nouveau lien à l’hôte.');
    case 'invite_invalid': return tr('Lien d’invitation invalide ou expiré : demande une nouvelle invitation à l’hôte.');
    case 'room_full':
    case 'guest_limit': return tr('Le salon est complet.');
    case 'banned': return tr('Tu ne peux pas rejoindre ce salon avec ce pseudo.');
    case 'name_taken': return tr('Ce pseudo est déjà pris dans le salon : choisis-en un autre.');
    case 'room_not_found': return tr('Ce salon n’existe plus.');
    case 'too_many_entries':
    case 'rate_limited': return tr('Trop d’entrées sur ce lien : réessaie dans quelques minutes.');
    case 'invalid_name': return tr('Pseudo refusé : choisis-en un autre.');
    case 'network': return tr('Serveur injoignable : vérifie ta connexion et réessaie.');
    default: return tr('Entrée dans le salon impossible pour le moment.');
  }
}
