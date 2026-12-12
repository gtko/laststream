/* Accueil hors connexion : ce qui se lit sans internet (logique pure, testée sans DOM). Voir offlineHome.ts. */

import type { DownloadItem } from '../downloads/types';
import type { IndexedTitle } from '../mediaServers/types';
import type { ProgressEntry } from '../data/userStore';
import { t } from '../i18n';

/** Ce qui se lit hors connexion, dans l'ordre d'affichage. */
export interface OfflineEntry {
  key: string;
  type: 'movie' | 'tv';
  id: string;
  name: string;
  season?: number;
  episode?: number;
  /** Légende sous l'affiche (« S1 · É5 », « Sur Plex du salon »…). */
  caption: string;
}

const epCaption = (s?: number, e?: number) => (s != null && e != null ? t('S{s} · É{e}', { s, e }) : '');

/** Téléchargements terminés, les plus récents d'abord, un par fichier (épisode ou film). */
export function downloadEntries(items: readonly DownloadItem[]): OfflineEntry[] {
  return items
    .filter((it) => it.state === 'done' && /^(movie|tv):\d+$/.test(it.metaId))
    .slice()
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .map((it) => {
      const [type, id] = it.metaId.split(':') as ['movie' | 'tv', string];
      const name = it.source.ref?.name || it.title;
      return { key: it.metaId, type, id, name, season: it.season, episode: it.episode, caption: epCaption(it.season, it.episode) || t('Téléchargé') };
    });
}

/** Titres des serveurs locaux reconnus (identifiant TMDB connu), hors ceux déjà téléchargés ; séries : épisode à reprendre. */
export function libraryEntries(titles: readonly IndexedTitle[], skip: ReadonlySet<string>, resume: (key: string) => ProgressEntry | null): OfflineEntry[] {
  const out: OfflineEntry[] = [];
  for (const ti of titles) {
    if (!ti.tmdb) continue;
    const key = ti.type + ':' + ti.tmdb;
    if (skip.has(key)) continue;
    const p = ti.type === 'tv' ? resume(key) : null;
    const season = ti.type === 'tv' ? (p?.season ?? 1) : undefined;
    const episode = ti.type === 'tv' ? (p?.episode ?? 1) : undefined;
    out.push({ key, type: ti.type, id: String(ti.tmdb), name: ti.title, season, episode, caption: ti.type === 'tv' ? epCaption(season, episode) : (ti.year ? String(ti.year) : t('Film')) });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

/** Carte du catalogue (qui ouvre la fiche, `data-open`) changée en carte qui lance la lecture : la fiche a besoin d'internet. */
/** Le ruban « Top 10 » du catalogue n'a pas de sens ici : retiré (et son annonce `rankLabel` dans l'étiquette). */
export function toPlayCard(cardHTML: string, i: number, rankLabel = ''): string {
  let out = cardHTML.replace(/ data-open="[^"]*"/, ' data-offline-play="' + i + '"').replace(/<span class="rib-top"[^>]*>[\s\S]*?<\/span>/, '');
  if (rankLabel) out = out.split(', ' + rankLabel).join('');
  return out;
}
