import { getInvites } from '../data/socialApi';
import { getState, loadActivity, subscribe } from '../data/socialStore';
import { userStore } from '../data/userStore';
import { sortedFriends } from './partyfriends';
import { activityText } from './socialActivity';
import { ago, avatarHTML, SEEN_LABEL, shortName } from './socialFmt';
import { inviteToParty } from './socialHooks';
import { state } from './state';
import { detailEl } from './dom';
import { esc, rewriteKeepingFocus } from './util';
import { t } from '../i18n';

const FRIENDS_MAX = 5;
const ACTIVITY_MAX = 4;

let gen = 0;
let host: HTMLElement | null = null;
let owner = '';
let activityStatus = 'loading';
let freeTickets: number | null = null;
let subscribed = false;
let withFriends = true;
let withActivity = true;
const written = new WeakMap();

const plural = (n: number, word: string) => n + ' ' + word + (n > 1 ? 's' : '');

function friendsCard() {
  const all = sortedFriends().filter((f) => !f.muted);
  const online = all.filter((f) => f.status === 'online');
  const rows = online.slice(0, FRIENDS_MAX).map((f) => {
    const name = shortName(f);
    return '<li class="ens-frow">' + avatarHTML(f, 'ss-av-m', f.status) + '<span class="ens-fnm"><b>' + esc(name) + '</b><small>' +
      (f.watching ? t('En ligne · regarde {title}', { title: esc(f.watching.title) }) : esc(SEEN_LABEL[f.status] || '')) + '</small></span>' +
      '<button type="button" class="btn btn-ghost ens-sbtn" data-ens-invite="' + esc(f.pid) + '" aria-label="' + t('Inviter {name} dans un salon', { name: esc(name) }) + '">' + t('Inviter') + '</button></li>';
  });
  return '<section class="ens-card" aria-labelledby="ens-h-friends"><h2 id="ens-h-friends">' + t('Disponibles maintenant') + '</h2>' +
    (rows.length ? '<ul class="ens-flist">' + rows.join('') + '</ul>' : '<p class="ens-note">' + (all.length ? t('Personne n’est en ligne pour l’instant.') : t('Aucun ami pour l’instant.')) + '</p>') +
    '<a class="btn btn-ghost ens-sbtn ens-all" href="#/friends" data-go>' + (all.length ? t('Tout voir ({length})', { length: plural(all.length, 'ami') }) : t('Trouver des amis')) + '</a></section>';
}

function activityCard() {
  const items = [...getState().activity].sort((a, b) => b.at - a.at).slice(0, ACTIVITY_MAX);
  const body = items.length
    ? '<ul class="ens-act-list">' + items.map((it) => '<li><b>' + esc(shortName(it)) + '</b> ' + esc(activityText(it)) + (ago(it.at) ? ' · ' + esc(ago(it.at)) : '') + '</li>').join('') + '</ul>'
    : '<p class="ens-note" role="status">' + (activityStatus === 'loading' ? t('Chargement…') : activityStatus === 'error' ? t('Activité indisponible pour le moment.') : t('Rien pour l’instant. Ce que regardent et notent tes amis apparaîtra ici.')) + '</p>';
  return '<section class="ens-card" aria-labelledby="ens-h-act"><h2 id="ens-h-act">' + t('Activité récente') + '</h2>' + body + '</section>';
}

function ticketsCard() {
  if (!freeTickets) return '';
  return '<section class="ens-card ens-tkt" aria-labelledby="ens-h-tkt"><h2 id="ens-h-tkt">' + t('Il te reste {freeTickets}', { freeTickets: plural(freeTickets, 'billet') }) + '</h2>' +
    '<p class="ens-note">' + t('Invite quelqu’un à regarder avec toi. Le billet peut déjà contenir un mot et 3 coups de cœur.') + '</p>' +
    '<a class="btn btn-primary ens-sbtn" href="#/settings/account" data-go>' + t('Envoyer un billet') + '</a></section>';
}

function paint() {
  if (!host || !host.isConnected || state.kind !== 'ensemble') return;
  const html = (withFriends ? friendsCard() : '') + (withActivity ? activityCard() : '') + ticketsCard();
  if (written.get(host) === html) return;
  written.set(host, html);
  rewriteKeepingFocus(host, html);
}

export function mountEnsembleSide(el: Element, friends = true, activity = true) {
  const mine = ++gen;
  withFriends = friends;
  withActivity = activity;
  host = el as HTMLElement;
  owner = userStore.currentProfile().id;
  activityStatus = 'loading';
  freeTickets = null;
  if (!subscribed) {
    subscribed = true;
    subscribe(() => paint());
  }
  paint();
  const current = () => mine === gen && owner === userStore.currentProfile().id;
  loadActivity({ limit: 8 }).then(
    () => { if (current()) { activityStatus = 'ok'; paint(); } },
    () => { if (current()) { activityStatus = 'error'; paint(); } },
  );
  getInvites().then(
    (d) => {
      if (!current()) return;
      freeTickets = (Array.isArray(d && d.invites) ? d.invites : []).filter((i) => i.state === 'free' && !i.revokedAt).length;
      paint();
    },
    () => {},
  );
}

(detailEl as HTMLElement).addEventListener('click', (e) => {
  if (state.kind !== 'ensemble') return;
  const btn = e.target instanceof Element ? e.target.closest<HTMLElement>('[data-ens-invite]') : null;
  if (!btn) return;
  e.preventDefault();
  void inviteToParty(btn.dataset.ensInvite as string);
});
