import { auth, isKidProfile, isServerMode } from '../data/auth';
import { inviteFriendToParty } from '../data/socialApi';
import { getState as socialState } from '../data/socialStore';
import { UserApiError } from '../data/userApi';
import { initialsOf } from '../party/lobbyModel';
import { avatarAttrs } from './avatar-art';
import { toast } from './dom';
import { avatarHTML, nameOf, SEEN_LABEL } from './socialFmt';
import { esc } from './util';
import { t, intlLocale } from '../i18n';

export const invitedPids = new Set<string>();

export function sortedFriends() {
  const st = socialState();
  const rank: Record<string, number> = { online: 0, away: 1, dnd: 2, offline: 3 };
  return [...st.friends, ...st.household].sort((a, b) => (rank[a.status] ?? 3) - (rank[b.status] ?? 3) || a.handle.full.localeCompare(b.handle.full, intlLocale()));
}

export function friendsListHTML(attr: string) {
  if (isKidProfile() || !isServerMode()) return '<p class="pl-empty">' + t('Les invitations d’amis ne sont pas disponibles ici.') + '</p>';
  const friends = sortedFriends();
  if (!friends.length) return '<p class="pl-empty">' + t('Aucun ami pour l’instant. Ajoute-en depuis la barre des amis.') + '</p>';
  return '<ul class="pl-friends">' + friends.map((f) => {
    const done = invitedPids.has(f.pid);
    return '<li class="pl-friend"><span class="pl-av"' + avatarAttrs(f.avatar, f.avatarColor) + ' aria-hidden="true"><span class="pl-av-ini">' + esc(initialsOf(f.handle.name)) + '</span></span>' +
      '<span class="pl-friend-t"><b>' + esc(f.handle.full) + '</b><span>' + (f.status === 'offline' ? t('Hors ligne') : f.watching ? t('Regarde {title}', { title: esc(f.watching.title) }) : t('En ligne')) + '</span></span>' +
      '<button type="button" class="pl-btn is-sec is-sm" data-' + attr + '="' + esc(f.pid) + '"' + (done ? ' disabled' : '') + '>' + (done ? t('Invité') : t('Inviter')) + '</button></li>';
  }).join('') + '</ul>';
}

export function friendPickerHTML() {
  if (isKidProfile() || !isServerMode()) return '';
  const friends = sortedFriends();
  if (!friends.length) return '<p class="pl-empty">' + t('Aucun ami pour l’instant : tu pourras partager le lien une fois le salon créé.') + '</p>';
  return '<ul class="pld-friends">' + friends.map((f) =>
    '<li><label class="pld-friend">' + avatarHTML(f, 'ss-av-m', f.status === 'offline' ? '' : f.status) +
    '<span class="pld-friend-t"><b>' + esc(nameOf(f)) + '</b><span>' + (f.watching ? t('Regarde {title}', { title: esc(f.watching.title) }) : esc(SEEN_LABEL[f.status] || t('Hors ligne'))) + '</span></span>' +
    '<input type="checkbox" name="friend" value="' + esc(f.pid) + '" aria-label="' + t('Inviter {f}', { f: esc(nameOf(f)) }) + '"><span class="pld-check" aria-hidden="true"></span></label></li>').join('') + '</ul>';
}

export async function inviteInto(roomId: string, pid: string) {
  const me = auth.profile ? auth.profile.id : '';
  try {
    await inviteFriendToParty(roomId, pid, me);
    invitedPids.add(pid);
    return true;
  } catch (err) {
    const code = err instanceof UserApiError ? err.code : '';
    toast(code === 'not_friend' ? t('Cette personne n’est pas dans tes amis.') : code === 'rate_limited' ? t('Trop d’invitations : réessaie dans un instant.')
      : code === 'not_member' ? t('Rejoins d’abord le salon pour inviter.') : t('Invitation impossible pour le moment.'));
    return false;
  }
}
