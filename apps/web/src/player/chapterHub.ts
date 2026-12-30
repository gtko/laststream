import { S, storeGet, storeSet } from './sessionState';
import { t as tr } from '../i18n';
import type { PlayerSession, PlayerUI } from './sessionTypes';

type ChaptersModule = typeof import('./sessionChapters');

const KEY = 'laststream.player.chapters';
let mod: ChaptersModule | null = null;
let loading: Promise<ChaptersModule | null> | null = null;

export const chaptersOn = () => storeGet(KEY) !== '0';

function load(): Promise<ChaptersModule | null> {
  if (!loading) loading = import('./sessionChapters').then((m) => { mod = m; return m; }).catch(() => { loading = null; return null; });
  return loading;
}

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

export function chapterKey(dir: 1 | -1): void {
  const ui = S.ui as PlayerUI;
  if (!chaptersOn()) { ui.toast(tr('Chapitres désactivés dans les réglages')); return; }
  if (mod && mod.jump(S.P, dir)) return;
  ui.toast(tr('Pas encore de chapitres pour cette vidéo'));
}

export function chaptersFlush(p: PlayerSession): void {
  if (mod) mod.flush(p);
}
