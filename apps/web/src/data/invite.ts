import { call } from './userApi';

/* Liens de parrainage : lecture du code depuis l'adresse de la page (`?invite=<code>` ou `#/join/<code>`), saisie
 * manuelle (lien entier ou code seul) et fabrication du lien à partager. */

const CODE_RE = /^[A-Za-z0-9_-]{4,64}$/;

/** Code d'un lien collé ou saisi : un code seul, ou une adresse portant `?invite=` / `#/join/`. Vide si illisible. */
export function normalizeInviteCode(raw: string): string {
  const text = raw.trim();
  // Clé bêta (LS-XXXX-XXXX-XXXX) : toujours en majuscules, même saisie en minuscules.
  if (/^ls(-[0-9a-z]{4}){3}$/i.test(text)) return text.toUpperCase();
  if (CODE_RE.test(text)) return text;
  const m = /[?&]invite=([A-Za-z0-9_-]{4,64})/.exec(text) ?? /#\/join\/([A-Za-z0-9_-]{4,64})/.exec(text);
  return m?.[1] ?? '';
}

/** Code d'invitation de l'adresse courante (`search` et `hash` de la page), ou une chaîne vide. */
export function parseInviteCode(search: string, hash: string): string {
  const m = /^#\/join\/([A-Za-z0-9_-]{4,64})\/?$/.exec(hash);
  if (m?.[1]) return m[1];
  const q = new URLSearchParams(search).get('invite');
  return q && CODE_RE.test(q) ? q : '';
}

/** Lien à partager : l'adresse publique de l'application suivie de `/?invite=<code>`. */
export function inviteLink(base: string, code: string): string {
  return base.replace(/\/+$/, '') + '/?invite=' + encodeURIComponent(code);
}

/** Adresse sans le code d'invitation (après l'inscription ou l'abandon), pour ne pas le garder dans la barre d'adresse. */
export function withoutInvite(search: string, hash: string): { search: string; hash: string } {
  const q = new URLSearchParams(search);
  q.delete('invite');
  const qs = q.toString();
  return { search: qs ? '?' + qs : '', hash: hash.startsWith('#/join/') ? '' : hash };
}

/** Raison d'un billet qui ne vaut plus (réponse de la vérification). */
type InviteReason = 'expired' | 'used' | 'revoked' | 'unknown';
/** Coup de cœur joint à un billet : identifiant en chaîne, une affiche et un fond (adresses https seulement, sinon chaîne vide). */
interface InvitePick { id: string; type: string; name: string; poster?: string | null; background?: string | null }
/** Parrain du billet : pseudo, identifiant public `Nom#TAG` (null si absent) et avatar (URL ou null). */
interface InviteInviter { name: string; handle: string | null; avatar: string | null }
/**
 * Résultat de `GET /user/invites/check?code=` (contrat invitations v3, partie B) : `{ valid: true, inviter, message, picks,
 * expiresAt, number }` ou `{ valid: false, reason }`. `inviter` vaut null pour un billet de l'administrateur.
 */
interface InviteCheck {
  valid: boolean;
  reason?: InviteReason;
  inviter?: InviteInviter | null;
  message?: string | null;
  picks?: InvitePick[] | null;
  /** Fin de validité du billet (ISO), ou null. */
  expiresAt?: string | null;
  /** Numéro de billet (1000 à 9999). */
  number?: number | null;
}

/** Vérifie un code de billet sans session (le code n'est pas consommé). */
export const checkInviteTicket = (code: string) =>
  call<InviteCheck>('/invites/check?code=' + encodeURIComponent(code), { anonymous: true });
