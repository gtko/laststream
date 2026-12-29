/* Carte d'une soirée planifiée (LAST-199) : titre, date et heure locales (Intl), hôte, invités avec pastille de réponse, rendez-vous
 * récurrent, statut annulée, réponses Je viens / Peut-être / Refuser, ouverture du salon (hôte) et lien Rejoindre. Pure : rend du
 * HTML à partir d'une soirée du protocole, tout texte dynamique passe par esc. */
import { eveningDay, friendName } from '../data/homeSocial';
import { avatarHTML } from './socialFmt';
import { esc } from './util';
import { t, intlLocale } from '../i18n';
import type { Evening, EveningGuest, EveningRecurrence } from '@laststream/protocol/social';
import '../styles/evenings.css';

/** Fenêtre d'ouverture du salon par l'hôte : de T-15 min à T+2 h (miroir du serveur). */
const OPEN_BEFORE_MS = 15 * 60 * 1000;
const OPEN_AFTER_MS = 2 * 3600 * 1000;
/** Invités montrés sur la carte ; les suivants sont comptés. */
const GUESTS_SHOWN = 6;

const TIME = new Intl.DateTimeFormat(intlLocale(), { hour: '2-digit', minute: '2-digit' });
const DATE = new Intl.DateTimeFormat(intlLocale(), { weekday: 'short', day: 'numeric', month: 'short' });
const WEEKDAY = new Intl.DateTimeFormat(intlLocale(), { weekday: 'long' });

/** [glyphe de la pastille, libellé] de chaque réponse. */
const RESP: Record<string, [string, string]> = { yes: ['✓', 'vient'], maybe: ['?', t('peut-être')], no: ['×', t('ne vient pas')], pending: ['…', t('n’a pas répondu')] };
/** Boutons de réponse : [réponse, libellé]. */
const ANSWERS: [string, string][] = [['yes', t('Je viens')], ['maybe', t('Peut-être')], ['no', t('Refuser')]];

/** Libellé du jour : « Ce soir », « Demain », puis « ven. 30 oct. » (le jour d'une soirée passée n'est jamais « Ce soir »). */
export function dayLabel(ts: number, now = Date.now()) {
  const d = new Date(ts);
  const today = new Date(now);
  today.setHours(0, 0, 0, 0);
  if (d.getTime() >= today.getTime()) {
    const word = eveningDay(ts, now);
    if (word === t('Ce soir') || word === t('Demain')) return word;
  }
  return DATE.format(d);
}

export const timeLabel = (ts: number) => TIME.format(new Date(ts));

/** « Chaque dimanche », « Un dimanche sur deux » ; chaîne vide pour une soirée ponctuelle. */
export function recurrenceLabel(r: EveningRecurrence | null | undefined, startsAt: number) {
  if (!r || r.freq !== 'weekly') return '';
  const day = WEEKDAY.format(new Date(startsAt));
  return r.interval === 2 ? t('Un {day} sur deux', { day }) : t('Chaque {day}', { day });
}

/** L'hôte peut ouvrir le salon : soirée maintenue, sans salon, entre T-15 min et T+2 h. */
export const canOpenRoom = (e: Evening, now = Date.now()) =>
  e.isHost && e.status === 'scheduled' && !e.party && now >= e.startsAt - OPEN_BEFORE_MS && now <= e.startsAt + OPEN_AFTER_MS;

/** Un invité peut répondre tant que la soirée est maintenue et n'a pas commencé. */
export const canAnswer = (e: Evening, now = Date.now()) => !e.isHost && e.status === 'scheduled' && now < e.startsAt;

function guestsHTML(e: Evening) {
  const list: EveningGuest[] = Array.isArray(e.guests) ? e.guests : [];
  if (!list.length) return '';
  const shown = list.slice(0, GUESTS_SHOWN).map((g) => {
    const [glyph, label] = RESP[g.response] || (RESP.pending as [string, string]);
    return '<li class="ev-guest"><span class="ev-av">' + avatarHTML(g.profile, 'ss-av-m') + '<i class="ev-resp is-' + esc(g.response in RESP ? g.response : 'pending') + '" aria-hidden="true">' + glyph + '</i></span>' +
      '<span class="sr-only">' + esc(friendName(g.profile)) + ' : ' + label + '</span></li>';
  }).join('');
  const more = list.length - GUESTS_SHOWN;
  return '<ul class="ev-guests" aria-label="' + t('Invités') + '">' + shown + (more > 0 ? '<li class="ev-more">+' + more + '<span class="sr-only"> ' + t('autres invités') + '</span></li>' : '') + '</ul>';
}

/** Modifier / annuler / arrêter (hôte) ou quitter (invité) : seulement tant que la soirée est maintenue et n'a pas commencé. */
function manageHTML(e: Evening, id: string, now: number, dis: string) {
  if (e.status !== 'scheduled' || now >= e.startsAt) return '';
  const series = !!(e.recurrence || e.seriesId);
  const btn = (act: string, label: string, extra = '') => '<button type="button" class="ev-link' + extra + '" data-evening-act="' + id + ':' + act + '"' + dis + '>' + label + '</button>';
  let out = '';
  if (e.isHost) out = btn('edit', t('Modifier')) + (series ? btn('stop', t('Arrêter la série'), ' is-danger') : '') + btn('cancel', series ? t('Annuler cette soirée') : t('Annuler la soirée'), ' is-danger');
  else if (series || e.myResponse === 'yes' || e.myResponse === 'maybe') out = btn('leave', series ? t('Quitter…') : t('Quitter la soirée'), ' is-danger');
  return out ? '<div class="ev-manage">' + out + '</div>' : '';
}

const summary = (e: Evening) => {
  const list: EveningGuest[] = Array.isArray(e.guests) ? e.guests : [];
  const yes = list.filter((g) => g.response === 'yes').length;
  const sub = e.isHost ? t('Tu organises cette soirée') : t('Proposée par {host}', { host: esc(friendName(e.host)) });
  return sub + (list.length ? ' ' + t('· {yes} sur {length} invité{v} confirmé', { yes, length: list.length, v: (list.length > 1 ? 's' : '') }) + (yes > 1 ? 's' : '') : '');
};

/**
 * Carte d'une soirée. `busy` : une action est en cours sur cette carte (boutons inertes, `aria-disabled`). Une invitation reçue
 * (sans réponse de ma part) est mise en avant.
 */
export function eveningCardHTML(e: Evening, o: { now?: number; busy?: boolean } = {}) {
  const now = o.now ?? Date.now();
  const id = esc(e.id);
  const cancelled = e.status === 'cancelled';
  const invite = !e.isHost && !cancelled && e.myResponse === 'pending' && now < e.startsAt;
  const rec = recurrenceLabel(e.recurrence, e.startsAt);
  const chips = (invite ? '<span class="ev-chip is-invite">' + t('Invitation') + '</span>' : '') + (cancelled ? '<span class="ev-chip is-cancelled">' + t('Annulée') + '</span>' : '') +
    (rec ? '<span class="ev-chip">' + esc(rec) + '</span>' : '');
  const dis = o.busy ? ' aria-disabled="true"' : '';
  let acts = '';
  if (canAnswer(e, now)) {
    acts += '<div class="ev-answers" role="group" aria-label="' + t('Ta réponse') + '">' + ANSWERS.map(([r, label]) =>
      '<button type="button" class="btn ev-btn' + (r === 'yes' && e.myResponse !== 'yes' ? ' btn-primary' : ' btn-ghost') + '" data-evening-act="' + id + ':' + r + '" aria-pressed="' + (e.myResponse === r) + '"' + dis + '>' + label + '</button>').join('') + '</div>';
  }
  if (!cancelled && e.party && e.party.partyId) {
    acts += '<a class="btn btn-primary ev-btn" href="#/party/' + encodeURIComponent(e.party.partyId) + '" data-go aria-label="' + t('Rejoindre le salon : {title}', { title: esc(e.title) }) + '">' + t('Rejoindre') + '</a>';
  } else if (canOpenRoom(e, now)) {
    acts += '<button type="button" class="btn btn-primary ev-btn" data-evening-act="' + id + ':open"' + dis + '>' + t('Ouvrir le salon') + '</button>';
  }
  if (acts) acts = '<div class="ev-acts">' + acts + '</div>';
  const manage = manageHTML(e, id, now, dis);
  return '<article class="ev-card' + (invite ? ' is-invite' : '') + (cancelled ? ' is-cancelled' : '') + '" data-evening="' + id + '" aria-labelledby="ev-t-' + id + '">' +
    '<div class="ev-when"><span class="ev-day">' + esc(dayLabel(e.startsAt, now)) + '</span><b class="ev-time">' + esc(timeLabel(e.startsAt)) + '</b></div>' +
    '<div class="ev-main">' + (chips ? '<div class="ev-chips">' + chips + '</div>' : '') +
    '<h3 class="ev-title" id="ev-t-' + id + '">' + esc(e.title) + '</h3><p class="ev-sub">' + summary(e) + '</p>' + guestsHTML(e) + manage + '</div>' + acts + '</article>';
}
