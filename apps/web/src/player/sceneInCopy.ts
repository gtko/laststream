/* Scène culte (LAST-1728) dont la réplique est introuvable dans les sous-titres en ligne du film (/lt/quote) : on la cherche
 * dans les sous-titres de la copie disponible elle-même (addon et OpenSubtitles, choisis par l'empreinte et le nom du
 * fichier, donc calés sur cette copie), dans la langue de l'utilisateur, en anglais et en français. Tout se passe sur
 * l'appareil, sans relais du flux. Module chargé à la demande. */
import { addonUrl, isConfigured } from '../data/config';
import { fetchSubtitleText } from '../data/subtitleText';
import { getLocale } from '../i18n';
import { pickDialogTracks, type DialogSource } from './dialogFind';
import { fetchExternalSubtitles } from './extsubs';
import { refinedAt, type SceneLaunch } from './sceneRefine';
import { fetchOpenSubParams, serverAlive } from './server';
import { parseSubtitles } from './subs';
import { normalizeLang } from './tracks';
import type { SourceView } from '../sources/info';

/** Pistes lues au plus par copie (une par langue). */
const MAX_TRACKS = 3;

/** Langues des pistes à lire : celle de l'interface, puis l'anglais et le français (les deux langues du catalogue). */
export function copyLangs(locale: string): string[] {
  return [...new Set([normalizeLang(locale), 'en', 'fr'].filter(Boolean))];
}

export interface CopySearch {
  view: SourceView;
  /** Adresse lisible de la copie (empreinte OpenSubtitles calculée par le serveur local quand il tourne). */
  url: string;
  imdb: string;
  scene: Pick<SceneLaunch, 'lines' | 'before' | 'after'>;
  signal: AbortSignal;
  /** Moment estimé (sous-titres en ligne) : la réplique la plus proche de lui, à quelques minutes près. Absent : tout le film. */
  near?: number | null;
}

/** Dépendances réseau (remplaçables dans les tests). */
export const copyDeps = {
  serverAlive,
  fetchOpenSubParams,
  fetchExternalSubtitles,
  fetchSubtitleText,
};

async function subtitlesOf(c: CopySearch, langs: string[]): Promise<Array<{ lang: string; url?: string }>> {
  const params = (await copyDeps.serverAlive().catch(() => false)) ? await copyDeps.fetchOpenSubParams(c.url).catch(() => null) : null;
  if (c.signal.aborted) return [];
  const addon = isConfigured() ? addonUrl('subtitles/movie/' + c.imdb + '.json') : null;
  const query = { type: 'movie' as const, id: c.imdb, hash: params && params.hash, size: (params && params.size) || c.view.sizeBytes || null, filename: c.view.filename };
  const list = await copyDeps.fetchExternalSubtitles(query, addon, langs[0] ?? 'en').catch(() => []);
  return list.map((t) => ({ ...t, lang: normalizeLang(t.lang) }));
}

async function readTrack(url: string, lang: string, signal: AbortSignal): Promise<DialogSource | null> {
  try {
    const cues = parseSubtitles(await copyDeps.fetchSubtitleText(url, signal), url);
    return cues.length ? { cues, offset: 0, rate: 1, lang } : null;
  } catch {
    return null;
  }
}

/** Moment de la réplique (secondes) dans la copie, ou null (près de `near` s'il est donné). */
export async function sceneInCopy(c: CopySearch): Promise<number | null> {
  if (!/^tt\d+$/.test(c.imdb)) return null;
  const langs = copyLangs(getLocale());
  const list = await subtitlesOf(c, langs);
  if (c.signal.aborted) return null;
  const tracks = pickDialogTracks(list.map((t, i) => ({ ...t, id: String(i), origin: 'external' })), langs, [], MAX_TRACKS);
  const sources = await Promise.all(tracks.map((t) => readTrack(t.url as string, t.lang, c.signal)));
  return refinedAt(sources.filter((s): s is DialogSource => s !== null), { ...c.scene, at: c.near ?? null });
}
