/* Onglet « Activité » de la barre latérale : fil des amis (socialStore.activity, GET /activity), le plus récent d'abord. */
import { ago, avatarHTML, episodeCode, nameHTML, posterBox } from './socialFmt.js';
import { esc } from './util.js';
import { t } from '../i18n';
import type { ActivityItem } from '../data/socialV3Api';

const VERB: Record<string, string> = {
  started: t('a commencé'),
  finished: t('a terminé'),
  rated: t('a noté'),
  noted: t('a posé une note sur'),
  favorited: t('a mis en favori'),
  listed: t('a ajouté à une liste'),
};

/** Phrase d'un événement : « a commencé Severance · S02E03 ». */
export function activityText(it: ActivityItem) {
  const m: Partial<ActivityItem['media']> = it.media || {};
  const ep = episodeCode({ type: (m.type as string) === 'tv' || m.type === 'series' ? 'series' : 'movie', season: m.season, episode: m.episode });
  return (VERB[it.kind] || t('a une activité sur')) + ' ' + (m.title || t('un titre')) + (ep ? ' · ' + ep : '') +
    (it.kind === 'rated' && it.rating != null ? ' · ★ ' + String(it.rating).replace('.', ',') : '');
}

function rowHTML(it: ActivityItem) {
  const who = { handle: it.handle, avatarColor: it.avatarColor, avatar: it.avatar };
  const m: Partial<ActivityItem['media']> = it.media || {};
  return '<li class="ss-item"><button type="button" class="ss-row" data-ss-act="open" data-pid="' + esc(it.pid) + '" data-fk="act:' + esc(it.id) + '">' +
    avatarHTML(who) + '<span class="ss-row-t"><span class="ss-name">' + nameHTML(who) + '</span>' +
    '<span class="ss-sub ss-sub-wrap">' + esc(activityText(it)) + '</span>' +
    '<span class="ss-sub">' + esc(ago(it.at)) + '</span></span>' +
    (m.poster ? posterBox(m.poster, m.title, 'ss-poster-s') : '') + '</button></li>';
}

/** Contenu du fil. `status` : 'loading' | 'error' | 'ok'. */
export function activityHTML(items: ActivityItem[], status: string) {
  if (status === 'error') return '<p class="ss-empty" role="alert">' + t('Activité indisponible.') + ' <button type="button" class="ss-link" data-ss-act="act-retry">' + t('Réessayer') + '</button></p>';
  if (!items.length) {
    return status === 'loading' ? '<p class="ss-empty" role="status">' + t('Chargement…') + '</p>'
      : '<p class="ss-empty">' + t('Rien pour l’instant. Ce que regardent et notent tes amis apparaîtra ici.') + '</p>';
  }
  return '<ul class="ss-list">' + items.map(rowHTML).join('') + '</ul>';
}
