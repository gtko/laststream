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

const MAX_TRACKS = 3;

export function copyLangs(locale: string): string[] {
  return [...new Set([normalizeLang(locale), 'en', 'fr'].filter(Boolean))];
}

export interface CopySearch {
  view: SourceView;
  url: string;
  imdb: string;
  scene: Pick<SceneLaunch, 'lines' | 'before' | 'after'>;
  signal: AbortSignal;
  near?: number | null;
}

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

export async function sceneInCopy(c: CopySearch): Promise<number | null> {
  if (!/^tt\d+$/.test(c.imdb)) return null;
  const langs = copyLangs(getLocale());
  const list = await subtitlesOf(c, langs);
  if (c.signal.aborted) return null;
  const tracks = pickDialogTracks(list.map((t, i) => ({ ...t, id: String(i), origin: 'external' })), langs, [], MAX_TRACKS);
  const sources = await Promise.all(tracks.map((t) => readTrack(t.url as string, t.lang, c.signal)));
  return refinedAt(sources.filter((s): s is DialogSource => s !== null), { ...c.scene, at: c.near ?? null });
}
