/* « Lecture » : branche les boutons de l'interface sur le sélecteur de sources (src/sources) et le lecteur (src/player). */
import { getAutoplay } from '../data/prefs';
import { canonAiredOn } from '../data/series';
import { closePlayer, playBest, prelaunch } from '../player/sessionLoader';
import { setReadyKeyOf } from './prelaunchBadge';
import { nextToWatch } from './fiche';
import { hv } from './hover';
import { state } from './state';
import type { Json } from '../data/lt';

type Best = Parameters<typeof playBest>;

/** Cible de lecture d'après le bouton « Lecture » (fiche, épisode, aperçu au survol) ; null si le titre est inconnu. */
/** `model` : titre donné (menu contextuel d'une affiche) ; sans lui, le titre est celui de la fiche ouverte. */
export function requestFrom(btn: Element, model: Json = null) {
  const hc = !model && btn.closest('#hovercard, #tv-peek');
  let type; let id; let name; let season = null; let episode = null;
  const ep = model ? null : btn.closest<HTMLElement>('.ep');
  if (hc) {
    const it = state.byKey.get(hv.key);
    if (!it) return null;
    ({ type, id, name } = it);
    if (type === 'tv') { season = 1; episode = 1; }
  } else {
    const m = model || state.model;
    if (!m) return null;
    ({ type, name } = m);
    id = m.id;
    if (type === 'tv') {
      if (ep) {
        [season, episode] = (ep.dataset.ep as string).split(':').map(Number);
      } else {
        const n = nextToWatch(m);
        season = n ? n.s : 1;
        episode = n ? n.e : 1;
      }
    }
  }
  return { type, id: String(id), name, season, episode, key: type + ':' + id };
}

export function playFrom(btn: Element, model: Json = null) {
  if (!model && (btn as HTMLElement).dataset.playKey) return playAiringEpisode(btn as HTMLElement);
  const request = requestFrom(btn, model);
  if (!request) return;
  // Le lecteur s'ouvre tout de suite ; la meilleure source est choisie dedans (ou le sélecteur, réglage désactivé).
  // Épisode diffusé dans les 14 prochains jours (data-air) : lisible, et « Pas encore disponible » si aucune source.
  const air = model ? undefined : btn.closest<HTMLElement>('.ep')?.dataset.air;
  void Promise.resolve(playBest(request, btn, air ? { notYetAired: air } : {})).catch(() => undefined);
}

/**
 * Carte ou ligne d'un épisode bientôt diffusé (calendrier, suivis, fiche) : data-play-key = clé du titre,
 * data-play-season / data-play-episode, data-name, data-air (date de diffusion). Lance la recherche de sources de cet épisode.
 */
async function playAiringEpisode(btn: HTMLElement) {
  const key = btn.dataset.playKey as string;
  const [type, id] = key.split(':');
  const it = state.byKey.get(key);
  const air = btn.dataset.air || '';
  // Numérotation de la structure canonique (TVDB ou groupe TMDB, comme la liste des épisodes) : l'épisode diffusé ce
  // jour-là fixe la saison, l'épisode et l'identifiant de flux. Sans correspondance, les numéros du bouton sont gardés.
  const canon = type === 'tv' && air ? await canonAiredOn(id, air).catch(() => null) : null;
  const request = {
    type, id: String(id), name: btn.dataset.name || (it && it.name) || '', key,
    season: canon ? canon.season : Number(btn.dataset.playSeason),
    episode: canon ? canon.episode : Number(btn.dataset.playEpisode),
    streamId: canon && canon.streamId ? canon.streamId : null,
  };
  void Promise.resolve(playBest(request, btn, air ? { notYetAired: air } : {})).catch(() => undefined);
}

/** Sélecteur de sources, ouvert dans le lecteur : choisir une source lance la lecture. */
export function openSources(request: Best[0], opener: Best[1]) {
  return playBest(request, opener, { picker: true });
}

/** Reprise directe (carte « Reprendre la lecture ») : meilleure source, position enregistrée. `extra` : options de playBest. */
export function playDirect(request: Best[0], opener: Best[1], extra: Best[2] = {}) {
  return playBest(request, opener, { resume: 'auto', ...extra });
}

export const closeVideo = closePlayer;

// Lancement anticipé (player/prelaunch.ts) : sur une vraie intention, sources, choix et lien sont préparés avant le clic.
// Intention = focus maintenu sur « Lecture » (fiche, épisode) ou sur une carte « Reprendre la lecture », souris posée 0,8 s
// dessus, ou fiche ouverte (ui/fichePrelaunch.ts).
// Une seule préparation active à la fois (prelaunch.ts annule la précédente).
export const PREFETCH_FOCUS_MS = 1000;
export const PREFETCH_FICHE_MS = 400;
export const PREFETCH_RESUME_MS = 900;
export const PREFETCH_HOVER_MS = 800;
let focusTimer: ReturnType<typeof setTimeout> | undefined;
let hoverTimer: ReturnType<typeof setTimeout> | undefined;
const playBtn = (t: EventTarget | null) => (t instanceof Element ? t.closest<HTMLElement>('[data-play]:not([data-play-key])') : null);
const resumeCard = (t: EventTarget | null) => (t instanceof Element ? t.closest<HTMLElement>('.cont-card[data-resume]:not(.cont-yt)') : null);

function resumeRequestFrom(card: HTMLElement) {
  const key = card.dataset.resume || '';
  const [type, id] = key.split(':');
  if ((type !== 'movie' && type !== 'tv') || !id) return null;
  const it = state.byKey.get(key);
  const season = type === 'tv' ? Number(card.dataset.season) || 1 : null;
  const episode = type === 'tv' ? Number(card.dataset.episode) || 1 : null;
  return { type: type as 'movie' | 'tv', id: String(id), name: (it && it.name) || '', season, episode, key };
}

function prepare(b: HTMLElement) {
  const r = requestFrom(b);
  if (r && getAutoplay()) prelaunch({ ...r, model: state.model && state.model.key === r.key ? state.model : null });
}
function prepareResume(card: HTMLElement) {
  const r = resumeRequestFrom(card);
  if (r && getAutoplay()) prelaunch(r);
}
function armPrefetch(e: FocusEvent) {
  clearTimeout(focusTimer);
  const b = playBtn(e.target);
  if (b) {
    const delay = b.closest('#detail') ? PREFETCH_FICHE_MS : PREFETCH_FOCUS_MS;
    focusTimer = setTimeout(() => prepare(b), delay);
    return;
  }
  const c = resumeCard(e.target);
  if (c) focusTimer = setTimeout(() => prepareResume(c), PREFETCH_RESUME_MS);
}
const disarmPrefetch = () => clearTimeout(focusTimer);
function armHover(e: PointerEvent) {
  if (e.pointerType !== 'mouse') return;
  const b = playBtn(e.target);
  if (!b) return;
  clearTimeout(hoverTimer);
  hoverTimer = setTimeout(() => prepare(b), PREFETCH_HOVER_MS);
}
document.addEventListener('focusin', armPrefetch);
document.addEventListener('focusout', (e) => { if (playBtn(e.target) || resumeCard(e.target)) disarmPrefetch(); });
document.addEventListener('pointerover', armHover);
document.addEventListener('pointerout', (e) => { if (playBtn(e.target) && !playBtn(e.relatedTarget)) clearTimeout(hoverTimer); });

// Badge « Prêt » (ui/prelaunchBadge.ts) : clé de demande d'un bouton, même forme que requestKey (sources/load.ts).
setReadyKeyOf((btn) => {
  const r = requestFrom(btn);
  return r ? [r.type, r.id, r.season ?? '', r.episode ?? ''].join(':') : null;
});
