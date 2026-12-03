/* Chapitres automatiques (LAST-1737) : réglage et porte d'entrée légère. Le travail (images, sous-titres, découpage, rendu)
 * est dans sessionChapters.js, chargé à la première lecture qui a une durée : rien de plus au démarrage de l'app. */
import { S, storeGet, storeSet } from './sessionState.js';
import { t as tr } from '../i18n';

const KEY = 'laststream.player.chapters';
let mod = null;
let loading = null;

/** Chapitres et rythme sur la barre : activés par défaut. */
export const chaptersOn = () => storeGet(KEY) !== '0';

function load() {
  if (!loading) loading = import('./sessionChapters.js').then((m) => { mod = m; return m; }).catch(() => { loading = null; return null; });
  return loading;
}

/** Relevé lent (1 s) de la session : images, sous-titres, nouveau découpage de temps en temps. */
export function chaptersTick(p, st) {
  if (!chaptersOn()) return;
  if (mod) mod.tick(p, st);
  else if (st.duration > 0) load();
}

export function toggleChapters() {
  const on = !chaptersOn();
  storeSet(KEY, on ? '1' : '0');
  if (!on && mod) mod.clear(S.P);
  S.ui.refreshPanel();
}

/** Scène suivante (1) ou précédente (-1) : PageSuiv / PagePréc, CH+ / CH− des télécommandes. */
export function chapterKey(dir) {
  if (!chaptersOn()) { S.ui.toast(tr('Chapitres désactivés dans les réglages')); return; }
  if (mod && mod.jump(S.P, dir)) return;
  S.ui.toast(tr('Pas encore de chapitres pour cette vidéo'));
}

/** Fermeture du lecteur : les coupures pas encore gardées le sont. */
export function chaptersFlush(p) {
  if (mod) mod.flush(p);
}
