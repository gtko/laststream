/*
 * Heure de fin sur les fiches (LAST-1703) :
 *  - film : « Fini vers 1 h 55 si tu lances maintenant » (ou « si tu reprends maintenant » quand il est entamé) ;
 *  - série, saison affichée : « Encore 3 épisodes avant minuit · Saison finie vers 2 h 10 si tu enchaînes ».
 * Recalculé toutes les 30 s tant que la fiche est affichée, et quand un épisode est marqué vu ou non vu.
 */
import { userStore } from '../data/userStore';
import { clockAt, endsAt, seriesPlan } from '../data/endTime';
import { detailEl } from './dom.js';
import { state } from './state.js';
import { fmtMin } from './util.js';
import { t as tr, tn } from '../i18n';

const EVERY_MS = 30_000;
/** Au-delà, l'heure de fin de saison ne parle plus (lendemain) : on donne la durée restante. */
const SEASON_CLOCK_MAX_SEC = 12 * 3600;

/** Titre de la fiche. */
interface EndsModel { key: string; type?: string; minutes?: number }
/** Épisode TMDB. */
interface EndsEpisode { air_date?: string; episode_number: number; runtime?: number }

let timer: ReturnType<typeof setInterval> | undefined | null = null;
/** Saison affichée : { key, n, eps } (épisodes TMDB), posée par loadSeason. */
let season: { key: string; n: number; eps: EndsEpisode[] } | null = null;

/** Film entamé : secondes restantes d'après « Reprendre », sinon null. */
function movieLeft(m: EndsModel) {
  const p = userStore.continueWatching().find((x) => x.key === m.key);
  if (!p || p.finished || p.suggested || !p.duration || !(p.position > 0)) return null;
  return Math.max(60, p.duration - p.position);
}

export function movieEndsText(m: EndsModel, now = Date.now()) {
  if (m.type === 'tv' || !((m.minutes as number) > 0)) return '';
  const left = movieLeft(m);
  const at = clockAt(endsAt(now, left ?? (m.minutes as number) * 60));
  return left !== null ? tr('Fini vers {heure} si tu reprends maintenant', { heure: at }) : tr('Fini vers {heure} si tu lances maintenant', { heure: at });
}

/** Épisodes restants de la saison (diffusés, non vus, dans l'ordre) : durées en secondes et avancée du premier. */
function remainingEpisodes(m: EndsModel, n: number, eps: EndsEpisode[], today: string) {
  const lens: number[] = [];
  let firstWatched = 0;
  for (const e of eps) {
    if (e.air_date && e.air_date > today) continue;
    if (userStore.isWatched(m.key, n, e.episode_number)) continue;
    const min = e.runtime || m.minutes || 0;
    if (!lens.length) {
      const pr = userStore.getProgress(m.key, n, e.episode_number);
      if (pr && pr.position > 0 && pr.duration > 0) firstWatched = pr.position;
    }
    lens.push(min * 60);
  }
  return { lens, firstWatched };
}

function seasonEndsText(m: EndsModel, n: number, eps: EndsEpisode[], now = Date.now()) {
  const today = new Date(now).toISOString().slice(0, 10);
  const { lens, firstWatched } = remainingEpisodes(m, n, eps, today);
  const plan = seriesPlan(now, lens, firstWatched);
  if (!plan) return '';
  const parts: string[] = [];
  if (plan.beforeMidnight !== null && plan.beforeMidnight < plan.total) {
    parts.push(plan.beforeMidnight === 0
      ? tr('Le prochain épisode finirait après minuit')
      : tn(plan.beforeMidnight, 'Encore {n} épisode avant minuit', 'Encore {n} épisodes avant minuit'));
  }
  if (plan.total === 1) parts.push(tr('Dernier épisode de la saison, fini vers {heure}', { heure: clockAt(plan.seasonEndsAt) }));
  else if (plan.remainingSec <= SEASON_CLOCK_MAX_SEC) parts.push(tr('Saison finie vers {heure} si tu enchaînes', { heure: clockAt(plan.seasonEndsAt) }));
  else parts.push(tr('Encore {duree} pour finir la saison', { duree: fmtMin(Math.round(plan.remainingSec / 60)) }));
  return parts.join(' · ');
}

/** Réécrit les lignes de la fiche affichée ; s'arrête quand la fiche n'est plus dans la page. */
export function refreshFicheEnds() {
  const m = (state as { model?: EndsModel | null }).model;
  const mv = (detailEl as HTMLElement).querySelector<HTMLElement>('[data-ends-movie]');
  const sr = (detailEl as HTMLElement).querySelector<HTMLElement>('#f-endsat');
  if (!m || (!mv && !sr)) { stop(); return; }
  if (mv) {
    const txt = movieEndsText(m);
    mv.textContent = txt;
    mv.hidden = !txt;
  }
  if (sr) {
    const txt = season && season.key === m.key ? seasonEndsText(m, season.n, season.eps) : '';
    sr.textContent = txt;
    sr.hidden = !txt;
  }
  if (!timer) timer = setInterval(refreshFicheEnds, EVERY_MS);
}

/** Saison chargée sur la fiche : la ligne « avant minuit / saison finie » suit la saison choisie. */
export function setFicheSeason(m: EndsModel, n: number, eps: EndsEpisode[]) {
  season = { key: m.key, n, eps };
  refreshFicheEnds();
}

function stop() {
  clearInterval(timer as ReturnType<typeof setInterval>);
  timer = null;
  season = null;
}
