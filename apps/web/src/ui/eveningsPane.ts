/* Onglets « Ce soir », « À venir » et « Passées » de la page Ensemble (LAST-199) : soirées planifiées du profil, lues par le magasin
 * des soirées (eveningsStore.ts) et tenues à jour par les trames temps réel. Les réponses (Je viens / Peut-être / Refuser) et
 * l'ouverture du salon passent par des boutons `data-evening-act="<id>:<action>"`. Un compteur de montage protège toute réponse
 * asynchrone : changer d'onglet, de page ou de profil rend caduque une action en vol. */
import { EVENING_FALLBACK, eveningErrorText } from '../data/eveningForm';
import { answerEvening, findEvening, getEveningList, loadEvenings, putEvening, subscribeEvenings } from '../data/eveningsStore';
import { openEvening, type EveningScope } from '../data/socialV3Api';
import { UserApiError } from '../data/userApi';
import { detailEl, toast } from './dom.js';
import { CONFIRM_KINDS, openEveningAction } from './eveningActions';
import { eveningCardHTML } from './eveningCard';
import { openEveningForm } from './eveningForm';
import { ICON } from './icons';
import { state } from './state.js';
import { esc, rewriteKeepingFocus } from './util';
import { t as tr } from '../i18n';

/** Onglets de cette page. */
export const EVENING_TABS = ['ce-soir', 'a-venir', 'passees'];
type Tab = 'ce-soir' | 'a-venir' | 'passees';

/** Portées lues par chaque onglet. */
const SCOPES: Record<Tab, EveningScope[]> = { 'ce-soir': ['upcoming', 'past'], 'a-venir': ['invites', 'upcoming'], passees: ['past'] };
/** Une soirée commencée depuis moins de 2 h reste dans « Ce soir » (l'hôte peut encore ouvrir le salon). */
const TONIGHT_GRACE_MS = 2 * 3600 * 1000;
/** Un onglet rouvert moins de 10 s après sa lecture n'appelle pas le serveur. */
const MAX_AGE_MS = 10_000;

/** [titre, texte] de l'état vide de chaque onglet. */
const EMPTY: Record<Tab, [string, string]> = {
  'ce-soir': [tr('Rien de prévu ce soir'), tr('Les soirées planifiées pour ce soir apparaîtront ici, avec les réponses de tes amis.')],
  'a-venir': [tr('Aucune soirée à venir'), tr('Les prochaines soirées et les invitations en attente apparaîtront ici.')],
  passees: [tr('Aucune soirée passée'), tr('Les soirées terminées resteront ici pour que tu puisses les retrouver.')],
};

const ERRORS: Record<string, string> = {
  evening_closed: tr('Cette soirée est annulée ou a déjà commencé.'),
  evening_not_found: tr('Cette soirée n’existe plus.'),
  evening_not_open: tr('Le salon s’ouvre 15 minutes avant le début et jusqu’à 2 heures après.'),
  too_many_rooms: tr('Tu as déjà trop de salons ouverts.'),
  party_unavailable: tr('Les salons ne sont pas disponibles sur ce serveur.'),
};

let tab: Tab = 'ce-soir';
let hostEl: HTMLElement | null = null;
let mountGen = 0;
let subscribed = false;
const busy = new Set<string>();
/** Dernier HTML écrit par panneau : un contenu identique n'est pas réécrit (le focus clavier reste en place). */
const lastHtml = new WeakMap<HTMLElement, string>();

const startOfDay = (ts: number) => { const d = new Date(ts); d.setHours(0, 0, 0, 0); return d.getTime(); };
const isToday = (ts: number, now: number) => startOfDay(ts) === startOfDay(now);

const retryBtn = (scope: string) => '<button type="button" class="btn btn-ghost ev-btn" data-evening-act="' + scope + ':retry">' + tr('Réessayer') + '</button>';
const message = (text: string) => '<p class="row-msg" role="status">' + esc(text) + '</p>';

function emptyHTML(t: Tab) {
  const [title, text] = EMPTY[t];
  return '<div class="wp-empty-box ens-empty"><span class="wp-empty-ico">' + ICON.party + '</span><h2>' + esc(title) + '</h2><p>' + esc(text) + '</p></div>';
}

const listHTML = (items: ReturnType<typeof getEveningList>['items'], now: number) =>
  '<ul class="ev-list">' + items.map((e) => '<li>' + eveningCardHTML(e, { now, busy: busy.has(e.id) }) + '</li>').join('') + '</ul>';

function moreHTML(scope: EveningScope) {
  const l = getEveningList(scope);
  if (l.error && l.loaded) return message(tr('Impossible de charger la suite pour l’instant.')) + '<button type="button" class="btn btn-ghost ev-btn" data-evening-act="' + scope + ':more">' + tr('Réessayer') + '</button>';
  return l.nextCursor ? '<button type="button" class="btn btn-ghost ev-btn ev-more-btn" data-evening-act="' + scope + ':more"' + (l.loading ? ' aria-disabled="true"' : '') + '>' + tr('Voir plus') + '</button>' : '';
}

const section = (id: string, title: string, body: string) => '<section class="ev-sec" aria-labelledby="ev-h-' + id + '"><h2 class="ev-h" id="ev-h-' + id + '">' + esc(title) + '</h2>' + body + '</section>';

/** Soirées de « Ce soir » : celles du jour à venir, plus celles commencées depuis moins de 2 h. */
function tonight(now: number) {
  const seen = new Set<string>();
  return [...getEveningList('upcoming').items.filter((e) => isToday(e.startsAt, now)),
    ...getEveningList('past').items.filter((e) => e.status === 'scheduled' && e.startsAt >= now - TONIGHT_GRACE_MS)]
    .filter((e) => !seen.has(e.id) && seen.add(e.id))
    .sort((a, b) => a.startsAt - b.startsAt);
}

/** Contenu d'un onglet à l'instant `now`. */
export function paneHTML(t: string, now: number = Date.now()): string {
  const scopes = SCOPES[t as Tab];
  const failed = scopes.find((s) => !getEveningList(s).loaded && getEveningList(s).error && !getEveningList(s).loading);
  if (failed) return message(tr('Impossible de charger les soirées pour l’instant.')) + retryBtn(failed);
  if (scopes.some((s) => !getEveningList(s).loaded)) return message(tr('Chargement…'));
  if (t === 'ce-soir') {
    const items = tonight(now);
    return items.length ? listHTML(items, now) : emptyHTML(t as Tab);
  }
  if (t === 'passees') {
    const items = getEveningList('past').items;
    return items.length ? listHTML(items, now) + moreHTML('past') : emptyHTML(t as Tab);
  }
  const invites = getEveningList('invites').items.filter((e) => e.status === 'scheduled' && e.startsAt > now);
  const ids = new Set(invites.map((e) => e.id));
  const later = getEveningList('upcoming').items.filter((e) => !isToday(e.startsAt, now) && !ids.has(e.id));
  if (!invites.length && !later.length) return emptyHTML(t as Tab);
  return (invites.length ? section('inv', tr('Invitations reçues'), listHTML(invites, now)) : '') +
    (later.length ? section('next', invites.length ? tr('Prochaines soirées') : tr('À venir'), listHTML(later, now) + moreHTML('upcoming')) : '');
}

function paint() {
  const el = hostEl;
  if (!el || !el.isConnected || state.kind !== 'ensemble') return;
  const html = paneHTML(tab);
  if (lastHtml.get(el) === html) return;
  lastHtml.set(el, html);
  rewriteKeepingFocus(el, html);
}

/** Monte l'onglet `t` dans `host` : état local remis à zéro, lecture des portées (cache court), affichage au fil des réponses. */
export function mountEveningsPane(host: Element, t: string): void {
  mountGen++;
  busy.clear();
  tab = SCOPES[t as Tab] ? (t as Tab) : 'ce-soir';
  hostEl = host as HTMLElement;
  if (!subscribed) {
    subscribed = true;
    subscribeEvenings(paint);
  }
  paint();
  for (const scope of SCOPES[tab]) void loadEvenings(scope, { maxAge: MAX_AGE_MS });
}

function failure(err: unknown, fallback: string) {
  toast(err instanceof UserApiError && ERRORS[err.code] ? (ERRORS[err.code] as string) : fallback);
}

function answer(id: string, response: 'yes' | 'maybe' | 'no', g: number) {
  busy.add(id);
  paint();
  let reason = '';
  void answerEvening(id, response, (err) => { reason = eveningErrorText(err); }).then((ok) => {
    if (g !== mountGen) return;
    busy.delete(id);
    if (!ok) toast(reason && reason !== EVENING_FALLBACK ? reason : tr('Ta réponse n’a pas pu être enregistrée.'));
    paint();
  });
}

function openRoom(id: string, g: number) {
  busy.add(id);
  paint();
  openEvening(id).then(
    (e) => {
      if (g !== mountGen) return;
      busy.delete(id);
      putEvening(e);
      if (e.party && e.party.partyId && state.kind === 'ensemble') location.hash = '#/party/' + encodeURIComponent(e.party.partyId);
      else toast(tr('Le salon n’a pas pu s’ouvrir.'));
      paint();
    },
    (err) => {
      if (g !== mountGen) return;
      busy.delete(id);
      failure(err, tr('Le salon n’a pas pu s’ouvrir.'));
      paint();
    },
  );
}

(detailEl as HTMLElement).addEventListener('click', (e) => {
  const host = hostEl;
  if (state.kind !== 'ensemble' || !host) return;
  const btn = e.target instanceof Element ? e.target.closest('[data-evening-act]') : null;
  if (!btn || !host.contains(btn)) return;
  e.preventDefault();
  if (btn.getAttribute('aria-disabled') === 'true') return;
  const v = btn.getAttribute('data-evening-act') || '';
  const cut = v.lastIndexOf(':');
  const id = v.slice(0, cut);
  const act = v.slice(cut + 1);
  if (act === 'yes' || act === 'maybe' || act === 'no') {
    if (!busy.has(id)) answer(id, act, mountGen);
  } else if (act === 'open') {
    if (!busy.has(id)) openRoom(id, mountGen);
  } else if (act === 'edit' || CONFIRM_KINDS.includes(act)) {
    const ev = findEvening(id);
    if (!ev) return;
    if (act === 'edit') openEveningForm({ evening: ev, opener: btn });
    else openEveningAction(act, ev, btn);
  } else if (act === 'more') {
    void loadEvenings(id as EveningScope, { more: true });
  } else if (act === 'retry') {
    void loadEvenings(id as EveningScope, { force: true });
  }
});
