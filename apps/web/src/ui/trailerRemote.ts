/* Bande-annonce (fenêtre YouTube) à la télécommande, en mode TV.
 *
 * Avant : la sélection entrait dans l'iframe YouTube, qui gardait alors toutes les touches (impossible de mettre en pause,
 * d'avancer ou de fermer). Maintenant, comme dans le lecteur : l'iframe ne prend jamais la sélection, une barre à nous
 * (Lecture / pause, barre de progression) pilote YouTube par son API IFrame ;
 * - les flèches passent d'un bouton à l'autre (✕ en haut, Lecture et barre en bas) ;
 * - sur la barre, gauche / droite reculent ou avancent de 10 s ;
 * - OK met en pause ou relance (sur ✕ : ferme) ; Retour ferme (géré par la fenêtre). */
import { ICON } from './icons';
import { watchPlayback } from './playback';
import { YT_ORIGIN } from './constants';
import { isTvMode } from './playerRemote';
import { t } from '../i18n';

const TRAILER_SEEK_S = 10;

type Spot = 'close' | 'play' | 'seek' | 'none';
type TrailerAction = { type: 'toggle' } | { type: 'seek'; by: number } | { type: 'focus'; to: Exclude<Spot, 'none'> } | null;

/** Touche de la télécommande dans la fenêtre de bande-annonce. `null` : comportement normal (OK sur ✕, Retour…). Fonction pure, testée. */
export function trailerKey(key: string, at: Spot): TrailerAction {
  if (key === 'Enter' || key === 'Select') return at === 'close' ? null : { type: 'toggle' };
  if (key === 'MediaPlayPause' || key === ' ') return { type: 'toggle' };
  if (key === 'ArrowUp') return { type: 'focus', to: 'close' };
  if (key === 'ArrowDown') return { type: 'focus', to: at === 'close' || at === 'none' ? 'play' : at };
  return key === 'ArrowLeft' || key === 'ArrowRight' ? sideKey(key === 'ArrowLeft' ? -1 : 1, at) : null;
}

/** Gauche (-1) / droite (1) : ±10 s sur la barre, sinon de Lecture vers la barre. */
function sideKey(dir: -1 | 1, at: Spot): TrailerAction {
  if (at === 'seek') return { type: 'seek', by: dir * TRAILER_SEEK_S };
  if (at === 'play' && dir === 1) return { type: 'focus', to: 'seek' };
  return { type: 'focus', to: at === 'none' ? 'play' : at };
}

/** Commande de l'API IFrame de YouTube (même message que preview.postYT, sans charger l'aperçu). */
function postYT(iframe: HTMLIFrameElement, func: string, args: unknown[] = []): void {
  try { iframe.contentWindow?.postMessage(JSON.stringify({ event: 'command', func, args }), YT_ORIGIN); } catch (_) { /* iframe fermée */ }
}

const clock = (s: number): string => {
  const v = Math.max(0, Math.floor(s));
  return Math.floor(v / 60) + ':' + String(v % 60).padStart(2, '0');
};

/** Paramètre d'adresse YouTube en mode TV : pas de commandes YouTube (inutilisables à la télécommande). */
export const tvTrailerParams = (): string => (isTvMode() ? '&controls=0' : '');

/**
 * Pose la barre de télécommande sous la vidéo de `box` (fenêtre de bande-annonce) en mode TV. `close` : bouton ✕ de la
 * fenêtre. Renvoie la fonction d'arrêt (rien hors mode TV).
 */
export function attachTrailerRemote(box: HTMLElement, iframe: HTMLIFrameElement, close: HTMLElement): () => void {
  if (!isTvMode()) return () => {};
  iframe.tabIndex = -1;
  const bar = document.createElement('div');
  bar.className = 'tr-bar';
  bar.innerHTML = '<button type="button" class="tr-play" aria-label="' + t('Lecture / pause') + '">' + ICON.pause + '</button>' + // eslint-disable-line laststream/no-html-sink -- icônes et libellés fixes
    '<div class="tr-seek" tabindex="0" role="slider" aria-label="' + t('Position') + '"><i class="tr-played"></i></div><span class="tr-time">0:00 / 0:00</span>';
  box.append(bar);
  const play = bar.querySelector('.tr-play') as HTMLElement;
  const seek = bar.querySelector('.tr-seek') as HTMLElement;
  const played = bar.querySelector('.tr-played') as HTMLElement;
  const time = bar.querySelector('.tr-time') as HTMLElement;
  let st = { playing: true, at: 0, dur: 0, stamp: performance.now() };
  const now = () => st.at + (st.playing ? (performance.now() - st.stamp) / 1000 : 0);
  const paint = () => {
    play.innerHTML = st.playing ? ICON.pause : ICON.play; // eslint-disable-line laststream/no-html-sink -- icônes fixes
    played.style.width = (st.dur ? Math.min(100, (now() / st.dur) * 100) : 0) + '%';
    time.textContent = clock(now()) + ' / ' + clock(st.dur);
  };
  const stopWatch = watchPlayback(iframe, (info: { playerState: number; currentTime?: number; duration?: number }) => {
    st = {
      playing: info.playerState === 1 || (info.playerState === 3 && st.playing),
      at: typeof info.currentTime === 'number' ? info.currentTime : now(),
      dur: typeof info.duration === 'number' && info.duration > 0 ? info.duration : st.dur,
      stamp: performance.now(),
    };
    paint();
  });
  const tick = setInterval(paint, 500);
  const spots: Record<Exclude<Spot, 'none'>, HTMLElement> = { close, play, seek };
  const where = (): Spot => (document.activeElement === close ? 'close' : document.activeElement === play ? 'play' : document.activeElement === seek ? 'seek' : 'none');
  const onKey = (e: KeyboardEvent) => {
    const action = trailerKey(e.key, where());
    if (!action) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    if (action.type === 'focus') { spots[action.to].focus({ focusVisible: true } as FocusOptions); return; }
    if (action.type === 'toggle') { postYT(iframe, st.playing ? 'pauseVideo' : 'playVideo'); st = { ...st, at: now(), playing: !st.playing, stamp: performance.now() }; }
    else { const to = Math.max(0, Math.min(st.dur || Infinity, now() + action.by)); postYT(iframe, 'seekTo', [to, true]); st = { ...st, at: to, stamp: performance.now() }; }
    paint();
  };
  document.addEventListener('keydown', onKey, true);
  play.addEventListener('click', () => onKey(new KeyboardEvent('keydown', { key: 'Enter' })));
  play.focus({ focusVisible: true } as FocusOptions);
  return () => { document.removeEventListener('keydown', onKey, true); clearInterval(tick); stopWatch(); bar.remove(); };
}
