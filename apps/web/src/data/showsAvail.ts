import { filterDocsAvailable, type DocsAvailDeps, type Ep } from './docsAvail';
import { showDetail, type ShowDetail, type ShowEntry } from './showsApi';

/*
 * Replay et émissions : une émission n'est affichée que si une extension (addon) en a au moins un épisode, parmi les
 * 3 derniers diffusés et les 3 premiers. Même mécanique que les documentaires (data/docsAvail.ts : extensions seulement,
 * jamais le débrideur ni de relais serveur des flux), avec ses propres verdicts (espace `show`) et une mémoire courte
 * (date inconnue = règle des titres récents : 3 jours si disponible, 24 h si absent), car le replay bouge chaque semaine.
 */

/** Espace des verdicts des émissions (mémoire de l'appareil et du serveur). */
export const SHOW_NS = 'show';
const PER_END = 3;

/** Épisodes à interroger : les 3 derniers diffusés (du plus récent), puis les 3 premiers de la première saison. */
export function probeEpisodes(d: Pick<ShowDetail, 'seasons' | 'last'>): Ep[] {
  const out: Ep[] = [];
  const add = (s: number, e: number): void => { if (e >= 1 && !out.some(([a, b]) => a === s && b === e)) out.push([s, e]); };
  if (d.last && d.last.season > 0) for (let i = 0; i < PER_END; i++) add(d.last.season, d.last.episode - i);
  const first = [...d.seasons].filter((s) => s.count > 0).sort((a, b) => a.number - b.number)[0];
  if (first) for (let e = 1; e <= Math.min(PER_END, first.count); e++) add(first.number, e);
  if (!out.length) add(1, 1);
  return out;
}

export interface ShowsAvailOpts {
  deps?: DocsAvailDeps;
  deadlineMs?: number;
  /** Émission montrée avant sa vérification puis trouvée absente (identifiant TMDB). */
  onAbsent?: (id: number) => void;
  detail?: (id: number) => Promise<Pick<ShowDetail, 'seasons' | 'last'>>;
}

/**
 * Émissions à afficher, dans l'ordre : celles qui ont une fiche TMDB et une copie dans les extensions. Les émissions du
 * guide sans fiche (`epg`) sont retirées : rien à ouvrir ni à vérifier. Voir filterDocsAvailable pour l'attente maximale.
 */
export async function filterShowsAvailable(shows: readonly ShowEntry[], opts: ShowsAvailOpts = {}): Promise<ShowEntry[]> {
  const detail = opts.detail ?? showDetail;
  const items = shows.filter((s) => !s.epg && typeof s.id === 'number').map((s) => ({
    type: 'tv' as const, id: s.id, key: String(s.id), ns: SHOW_NS, show: s,
    episodes: async () => probeEpisodes(await detail(Number(s.id))),
  }));
  const kept = await filterDocsAvailable(items, items.length, opts.deps, {
    deadlineMs: opts.deadlineMs, onAbsent: (key) => opts.onAbsent?.(Number(key)),
  });
  return kept.map((it) => it.show);
}

/** Émissions vérifiées d'une page : `keep` vérifie une liste, `visible` filtre, `onChange` prévient d'un retrait tardif. */
export interface ReplayAvail {
  keep: (list: readonly ShowEntry[]) => Promise<void>;
  visible: (list: readonly ShowEntry[]) => ShowEntry[];
  onChange: () => void;
}

/**
 * Tri des émissions de la page Replay et émissions. Une émission montrée avant la fin de sa vérification puis trouvée
 * absente est retirée : `onChange` est appelé une fois par salve (`delayMs`), pour un seul nouveau rendu.
 */
export function replayAvail(delayMs = 400, opts: Omit<ShowsAvailOpts, 'onAbsent'> = {}): ReplayAvail {
  const ok = new Set<number | string>();
  const absent = new Set<number>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const self: ReplayAvail = {
    onChange: () => {},
    keep: async (list) => {
      const kept = await filterShowsAvailable(list, { ...opts, onAbsent: (id) => {
        absent.add(id);
        if (timer === undefined) timer = setTimeout(() => { timer = undefined; self.onChange(); }, delayMs);
      } });
      kept.forEach((s) => ok.add(s.id));
    },
    visible: (list) => list.filter((s) => ok.has(s.id) && !(typeof s.id === 'number' && absent.has(s.id))),
  };
  return self;
}
