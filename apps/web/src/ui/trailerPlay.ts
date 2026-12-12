/* Fiche uniquement : la bande-annonce se lance, puis enchaîne sur la lecture (réglage « Lancer automatiquement après la
   bande-annonce »). Ni le héros de l'accueil ni la carte au survol n'utilisent ce module. */
import { isKidProfile } from '../data/auth';
import { getTrailerAutoplay } from '../data/prefs';
import type { SourceRequest } from '../sources/load';
import { isPlayerOpen, playBest, prelaunch } from '../player/sessionLoader';
import { detailEl, modal } from './dom';
import { watchPlayback } from './playback';
import { postYT } from './preview';
import { t } from '../i18n';

/** Préparation silencieuse de la lecture (sources, choix, lien), après l'ouverture de la fiche. */
export const PREFETCH_MS = 10000;
/** Compte à rebours affiché pendant les dernières secondes de la bande-annonce. */
export const COUNTDOWN_S = 5;
/** Fondu avant le lecteur. */
export const HANDOFF_MS = 600;
// Toute interaction annule l'enchaînement (défilement inclus, voir onScroll).
const CANCEL_EVENTS = ['pointerdown', 'keydown', 'wheel', 'touchstart'];
const SCROLL_TOLERANCE_PX = 8;

/** Réglage du profil : activé par défaut, désactivé par défaut pour les profils enfants. */
export const autoPlayOn = () => getTrailerAutoplay(isKidProfile());

/**
 * Pilote d'un enchaînement pour une fiche. `request` : cible de lecture (celle du bouton « Lecture ») ; `opener` : élément
 * qui ouvre le lecteur ; `alive()` : la fiche affichée est toujours celle-ci.
 * start() à l'affichage de la fiche, attach(iframe) quand la bande-annonce est montée, stop() au départ de la fiche.
 */
export function createTrailerPlay({ request, opener, alive }: { request: SourceRequest; opener: Element | null; alive: () => boolean }) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let cancelled = false;
  let done = false;
  let startY = 0;
  let listening = false;
  let unwatch: (() => void) | null = null;
  let iframe: HTMLIFrameElement | null = null;
  let countdown: HTMLElement | null = null;
  const root = detailEl as HTMLElement;

  // Pas de lancement si la fiche a changé, si un lecteur ou un mini-lecteur est ouvert, ou si une fenêtre est affichée.
  const canRun = () => alive() && !isPlayerOpen() && (modal as HTMLElement).hidden;

  const onInteract = () => cancel();
  const onScroll = () => { if (Math.abs(window.scrollY - startY) > SCROLL_TOLERANCE_PX) cancel(); };
  const listen = () => {
    if (listening) return;
    listening = true;
    CANCEL_EVENTS.forEach((ev) => window.addEventListener(ev, onInteract, { capture: true, passive: true }));
    window.addEventListener('scroll', onScroll, { passive: true });
  };
  const unlisten = () => {
    if (!listening) return;
    listening = false;
    CANCEL_EVENTS.forEach((ev) => window.removeEventListener(ev, onInteract, { capture: true }));
    window.removeEventListener('scroll', onScroll);
  };

  const hideCountdown = () => {
    if (countdown) { countdown.remove(); countdown = null; }
  };
  function cancel() {
    if (cancelled || done) return;
    cancelled = true;
    clearTimeout(timer);
    timer = undefined;
    unlisten();
    hideCountdown();
  }

  const prefetch = () => {
    timer = undefined;
    if (cancelled || done || document.hidden || !canRun()) return;
    prelaunch(request); // la lecture suivra la bande-annonce : sources, choix et lien préparés d'avance
  };

  const showCountdown = (left: number) => {
    if (!countdown) {
      const box = document.createElement('div');
      countdown = box;
      box.className = 'f-next-up';
      box.setAttribute('role', 'status');
      box.innerHTML = '<span class="f-next-txt"></span><button type="button" class="btn btn-ghost btn-sm" data-autocancel>' + t('Annuler') + '</button>';
      (box.querySelector('[data-autocancel]') as HTMLElement).addEventListener('click', cancel);
      (root.querySelector('.f-first') || root).appendChild(box);
    }
    (countdown.querySelector('.f-next-txt') as HTMLElement).textContent = t('Lecture dans {left} s', { left });
  };

  const handoff = () => {
    if (cancelled || done) return;
    if (!canRun()) { stop(); return; }
    done = true;
    clearTimeout(timer);
    timer = undefined;
    unlisten();
    hideCountdown();
    root.classList.add('is-handoff');
    setTimeout(() => {
      const end = () => root.classList.remove('is-handoff');
      if (!alive()) { end(); return; }
      Promise.resolve(playBest(request, opener, { resume: 'auto' })).then(end, end);
    }, HANDOFF_MS);
  };

  const onInfo = (info: { playerState: number; duration?: number; currentTime?: number }) => {
    if (done) return;
    if (info.playerState === 0) {
      if (cancelled) {
        // Annulée : la bande-annonce reboucle, comme avant le réglage.
        if (iframe) { postYT(iframe, 'seekTo', [0, true]); postYT(iframe, 'playVideo'); }
        return;
      }
      handoff();
      return;
    }
    if (cancelled || info.playerState !== 1 || typeof info.duration !== 'number' || typeof info.currentTime !== 'number') return;
    const left = info.duration - info.currentTime;
    if (left > 0 && left <= COUNTDOWN_S && canRun()) showCountdown(Math.max(1, Math.ceil(left)));
  };

  function stop() {
    cancelled = true;
    done = true;
    clearTimeout(timer);
    timer = undefined;
    unlisten();
    hideCountdown();
    if (unwatch) { unwatch(); unwatch = null; }
    iframe = null;
  }

  return {
    start() {
      startY = window.scrollY;
      listen();
      timer = setTimeout(prefetch, PREFETCH_MS);
    },
    attach(el: HTMLIFrameElement) {
      if (unwatch) unwatch();
      iframe = el;
      unwatch = watchPlayback(el, onInfo);
    },
    stop,
  };
}
