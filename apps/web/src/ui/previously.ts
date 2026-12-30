import './previously.css';
import { tmdb } from '../data/lt';
import { buildRecap } from '../data/previously';
import { lastActivity, markPrevSeen, pauseDays, prevDue, PREV_PAUSE_DAYS } from '../data/prevDue';
import { IMG } from './constants';
import { detailEl, modal, modalBody } from './dom';
import { closeModal, openModal } from './modal';
import { seasonEpisodes } from './seasons';
import { esc } from './util';
import { t as tr, tn } from '../i18n';
import type { Recap, RecapSeason } from '../data/previously';
import { unlockFeature } from '../data/features';

type RecapEp = Recap['last'];
interface PrevOpts { key: string; id: string | number; name: string; backdrop?: string | null; s: number; e: number; opener: Element | null; gate: boolean }
type EpRequest = { key: string; id: string | number; name?: string; season?: number | null; episode?: number | null };
type PrevSeries = { key: string; id: string | number; name: string; backdropPath?: string | null };

const PREV_SEASONS = 2;

const epTag = (s: number, e: number) => tr('S{s} É{e}', { s, e });

export function pauseText(days: number) {
  if (days >= 365) return tr('plus d’un an');
  if (days >= 60) return tn(Math.floor(days / 30), '{n} mois', '{n} mois');
  if (days >= 14) return tn(Math.floor(days / 7), '{n} semaine', '{n} semaines');
  return tn(Math.max(1, days), '{n} jour', '{n} jours');
}

async function seasonFor(id: string | number, n: number, stopAt: number | null): Promise<RecapSeason> {
  const d = await seasonEpisodes(id, n);
  const episodes = (d.episodes || []).map((e) => ({ episode_number: e.episode_number, name: e.name, overview: e.overview }));
  let overview = d.canonical ? '' : String(d.overview || '');
  const missing = episodes.some((e) => (stopAt === null || e.episode_number < stopAt) && !String(e.overview || '').trim());
  if (!d.canonical && (missing || !overview.trim())) {
    try {
      const en = await tmdb('tv/' + id + '/season/' + n, { language: 'en-US' });
      const byN = new Map<number, { overview?: string }>((en.episodes || []).map((e: { episode_number: number }) => [e.episode_number, e]));
      for (const e of episodes) if (!String(e.overview || '').trim()) e.overview = byN.get(e.episode_number)?.overview || '';
      if (!overview.trim()) overview = String(en.overview || '');
    } catch (_) {}
  }
  return { season: n, overview, episodes };
}

export async function loadRecap(id: string | number, s: number, e: number) {
  const numbers: number[] = [];
  for (let n = s; n >= Math.max(1, s - PREV_SEASONS); n--) numbers.push(n);
  const seasons = await Promise.all(numbers.map((n) => seasonFor(id, n, n === s ? e : null).catch(() => null)));
  return buildRecap(seasons.filter((x): x is RecapSeason => !!x), { season: s, episode: e });
}

function epBlock(ep: RecapEp, cls: string) {
  return '<li class="' + cls + '"><span class="pv-ep">' + esc(epTag(ep.season, ep.episode)) + (ep.name ? ' · ' + esc(ep.name) : '') + '</span>' +
    (ep.text ? '<p>' + esc(ep.text) + '</p>' : '') + '</li>';
}

function recapBodyHTML(recap: Recap | null) {
  if (!recap) return '<p class="pv-empty">' + esc(tr('Pas de résumé disponible pour cette série.')) + '</p>';
  const parts = [];
  for (const b of recap.briefs) {
    parts.push('<section class="pv-brief"><h3>' + esc(tr('La saison {season} en bref', { season: b.season })) + '</h3><p>' + esc(b.text) + '</p></section>');
  }
  if (recap.before.length) {
    parts.push('<section><h3>' + esc(tr('Les derniers épisodes')) + '</h3><ol class="pv-list">' + recap.before.map((ep) => epBlock(ep, 'pv-item')).join('') + '</ol></section>');
  }
  parts.push('<section class="pv-last"><h3>' + esc(tr('Là où tu t’es arrêté')) + '</h3><ol class="pv-list">' + epBlock(recap.last, 'pv-item is-last') + '</ol></section>');
  return parts.join('');
}

function shellHTML({ name, backdrop, s, e, days, gate }: Omit<PrevOpts, 'key' | 'id' | 'opener'> & { days: number | null }) {
  const when = days !== null && days >= 1 ? tr('Tu t’es arrêté il y a {duree}.', { duree: pauseText(days) }) + ' ' : '';
  return '<div class="pv' + (gate ? ' is-gate' : '') + '">' +
    '<header class="pv-head"' + (backdrop ? ' style="--pv-bg:url(\'' + esc(IMG('w1280', backdrop)) + '\')"' : '') + '>' +
    '<p class="pv-kicker">' + esc(tr('Précédemment')) + '</p>' +
    '<h2 class="pv-title">' + esc(name) + '</h2>' +
    '<p class="pv-sub">' + esc(when + tr('Rappel sans spoiler, jusqu’à {ep} exclu.', { ep: epTag(s, e) })) + '</p></header>' +
    '<div class="pv-body" aria-live="polite"><p class="pv-loading">' + esc(tr('Préparation du résumé…')) + '</p></div>' +
    '<footer class="pv-actions">' +
    '<button type="button" class="btn btn-primary btn-pill" data-pv-go>' + esc(tr('Lancer {ep}', { ep: epTag(s, e) })) + '</button>' +
    '<button type="button" class="btn btn-ghost btn-pill" data-pv-skip>' + esc(gate ? tr('Passer le résumé') : tr('Fermer')) + '</button>' +
    '</footer></div>';
}

export function openPreviously({ key, id, name, backdrop, s, e, opener, gate }: PrevOpts): Promise<boolean> {
  markPrevSeen(key, s, e);
  unlockFeature('precedemment');
  const days = pauseDays(lastActivity(key));
  openModal(shellHTML({ name, backdrop, s, e, days, gate }), opener, 'modal-pv');
  const root = (modalBody as HTMLElement).querySelector('.pv') as HTMLElement;
  const go = root.querySelector('[data-pv-go]') as HTMLElement;
  go.focus();
  void loadRecap(id, s, e).catch(() => null).then((recap) => {
    if (!root.isConnected) return;
    const body = root.querySelector('.pv-body') as HTMLElement;
    // eslint-disable-next-line laststream/no-html-sink
    body.innerHTML = recapBodyHTML(recap);
  });
  return new Promise((resolve) => {
    let done = false;
    const finish = (launch: boolean) => {
      if (done) return;
      done = true;
      obs.disconnect();
      resolve(launch);
    };
    const box = modal as HTMLElement;
    const obs = new MutationObserver(() => { if (box.hidden || !root.isConnected) finish(false); });
    obs.observe(box, { attributes: true, attributeFilter: ['hidden'] });
    obs.observe(modalBody as HTMLElement, { childList: true });
    root.addEventListener('click', (ev) => {
      const target = ev.target instanceof Element ? ev.target : null;
      if (!target) return;
      if (target.closest('[data-pv-go]')) { finish(true); closeModal(true); }
      else if (target.closest('[data-pv-skip]')) { finish(!!gate); closeModal(!!gate); }
    });
  });
}

export async function previouslyGate(request: EpRequest, opener: Element | null) {
  let show = null;
  try { show = await tmdb('tv/' + request.id); } catch (_) {}
  return openPreviously({
    key: request.key, id: request.id, name: (show && show.name) || request.name || '', backdrop: show && show.backdrop_path,
    s: request.season as number, e: request.episode as number, opener, gate: true,
  });
}

export function renderFichePrev(m: PrevSeries, n: { s: number; e: number }) {
  const page = detailEl as HTMLElement;
  const slot = page.querySelector<HTMLElement>('#f-prev');
  if (!slot) return;
  const due = prevDue(m.key, n.s, n.e);
  const days = pauseDays(lastActivity(m.key));
  // eslint-disable-next-line laststream/no-html-sink
  slot.innerHTML = due
    ? '<p class="f-prev-k">' + esc(tr('Précédemment')) + '</p>' +
      '<p class="f-prev-t">' + esc(tr('Ça fait {duree} : un petit rappel sans spoiler avant {ep} ?', { duree: pauseText(days ?? PREV_PAUSE_DAYS), ep: epTag(n.s, n.e) })) + '</p>' +
      '<div class="f-prev-a"><button type="button" class="btn btn-sm btn-primary" data-pv-open>' + esc(tr('Lire le résumé')) + '</button>' +
      '<button type="button" class="btn btn-sm btn-ghost" data-pv-pass>' + esc(tr('Passer')) + '</button></div>'
    : '<button type="button" class="link-btn f-prev-link" data-pv-open>' + esc(tr('Précédemment, sans spoiler')) + '</button>';
  slot.classList.toggle('is-due', due);
  slot.hidden = false;
  slot.onclick = async (ev) => {
    const target = ev.target instanceof Element ? ev.target : null;
    if (!target) return;
    if (target.closest('[data-pv-pass]')) {
      markPrevSeen(m.key, n.s, n.e);
      renderFichePrev(m, n);
      return;
    }
    const btn = target.closest('[data-pv-open]');
    if (!btn) return;
    const launch = await openPreviously({ key: m.key, id: m.id, name: m.name, backdrop: m.backdropPath, s: n.s, e: n.e, opener: btn, gate: false });
    if (slot.isConnected) renderFichePrev(m, n);
    if (launch) page.querySelector<HTMLElement>('[data-play]')?.click();
  };
}
