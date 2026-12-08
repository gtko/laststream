/*
 * « À regarder plus tard » : retrait automatique d'un titre une fois vu (LAST-1696). Un film sort de la liste dès qu'il est
 * marqué vu ; une série, quand tous ses épisodes le sont. Le retrait passe par userStore, donc la synchro Trakt / Simkl le
 * reprend comme un retrait à la main (Trakt fait de même avec sa watchlist). La bibliothèque n'est jamais touchée.
 * Chargé à la demande : n'alourdit pas le démarrage.
 */
// Découpage du build : sans ce lien vers auth, Rollup détache lt, userStore et config du morceau de démarrage en trois
// petits morceaux, ce qui coûte près de 1 Ko gzip au premier chargement (budget CI).
import './auth';
import { tmdb } from './lt';
import { userStore } from './userStore';
import { isWatchedComplete } from './watchedHistory';

const PREF_KEY = 'laststream.watchlater.autoremove';

/** Réglage de cet appareil : actif par défaut. */
export function autoRemoveOn(): boolean {
  try {
    return localStorage.getItem(PREF_KEY) !== '0';
  } catch {
    return true;
  }
}

export function setAutoRemove(on: boolean): void {
  try {
    localStorage.setItem(PREF_KEY, on ? '1' : '0');
  } catch {
    /* stockage indisponible : le réglage reste celui par défaut */
  }
}

/** Nombre d'épisodes d'une série (hors bonus), 0 si inconnu. */
async function episodeCount(id: string): Promise<number> {
  try {
    const raw = await tmdb<{ number_of_episodes?: number }>('tv/' + id);
    return Number(raw.number_of_episodes) || 0;
  } catch {
    return 0;
  }
}

/**
 * Après un « vu » : retire le titre de la liste s'il est désormais vu en entier. Renvoie true si le titre a été retiré.
 * `total` (séries) évite une requête quand le nombre d'épisodes est déjà connu.
 */
export async function leaveIfWatched(key: string, total?: number): Promise<boolean> {
  if (!autoRemoveOn() || !userStore.inLater(key)) return false;
  const [type, id = ''] = key.split(':');
  let done: boolean;
  if (type === 'movie') done = userStore.isWatched(key);
  else {
    const t = userStore.watchedTitle(key);
    if (!t) return false;
    const n = total ?? (await episodeCount(id));
    done = isWatchedComplete(t, n);
  }
  if (!done || !userStore.inLater(key)) return false;
  userStore.removeFromLater(key);
  return true;
}

/** Variante sans attente pour les appelants qui ne gèrent pas la promesse (lecteur, fin de lecture externe). */
export function leaveIfWatchedSoon(key: string): void {
  void leaveIfWatched(key).catch(() => undefined);
}
