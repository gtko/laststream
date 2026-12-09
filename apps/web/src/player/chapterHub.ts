/* Chapitres automatiques (LAST-1737) : réglage et porte d'entrée légère. Le travail (images, sous-titres, découpage, rendu)
 * est dans sessionChapters.ts, chargé à la première lecture qui a une durée : rien de plus au démarrage de l'app. */
import { S, storeGet, storeSet } from './sessionState';
import { t as tr } from '../i18n';
import type { PlayerSession, PlayerUI } from './sessionTypes';

type ChaptersModule = typeof import('./sessionChapters');

const KEY = 'laststream.player.chapters';
let mod: ChaptersModule | null = null;
let loading: Promise<ChaptersModule | null> | null = null;

/** Chapitres sur la barre : activés par défaut. */
export const chaptersOn = () => storeGet(KEY) !== '0';

function load(): Promise<ChaptersModule | null> {
  if (!loading) loading = import('./sessionChapters').then((m) => { mod = m; return m; }).catch(() => { loading = null; return null; });
  return loading;
}

/** Relevé lent (1 s) de la session : images, sous-titres, nouveau découpage de temps en temps. */
export function chaptersTick(p: PlayerSession, st: Parameters<ChaptersModule['tick']>[1]): void {
  if (!chaptersOn()) return;
  if (mod) mod.tick(p, st);
  else if (st.duration > 0) load();
}

export function toggleChapters(): void {
  const on = !chaptersOn();
  storeSet(KEY, on ? '1' : '0');
  if (!on && mod) mod.clear(S.P);
  (S.ui as PlayerUI).refreshPanel();
}

/** Scène suivante (1) ou précédente (-1) : PageSuiv / PagePréc, CH+ / CH− des télécommandes. */
export function chapterKey(dir: 1 | -1): void {
  const ui = S.ui as PlayerUI; // touches du lecteur : interface ouverte
  if (!chaptersOn()) { ui.toast(tr('Chapitres désactivés dans les réglages')); return; }
  if (mod && mod.jump(S.P, dir)) return;
  ui.toast(tr('Pas encore de chapitres pour cette vidéo'));
}

/** Fermeture du lecteur : les coupures pas encore gardées le sont. */
export function chaptersFlush(p: PlayerSession): void {
  if (mod) mod.flush(p);
}
