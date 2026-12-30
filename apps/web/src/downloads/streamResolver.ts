import { debrid, type DebridManager } from '../sources/debridClient';
import { clientCopiesOf, type SourceView } from '../sources/info';
import { refreshSources, type SourceRequest } from '../sources/load';
import { isAddonLinkUrl, isNativeLinkUrl } from './linkHosts';
import { debridLinkResolver } from './resolver';
import { DownloadError, type DownloadRef, type DownloadSource, type LinkResolver, type ResolvedFile } from './types';

export interface ResolveTarget {
  key: string;
  type: 'movie' | 'tv';
  id: string;
  name: string;
  season?: number;
  episode?: number;
}

export interface StreamResolverDeps {
  debrid?: () => Pick<DebridManager, 'resolve'>;
  refresh?: (req: SourceRequest) => Promise<{ views: readonly SourceView[] }>;
  linkPolicy?: LinkPolicy;
}

export type LinkPolicy = (url: URL) => boolean;

export const nativeLinkPolicy: LinkPolicy = isNativeLinkUrl;

const sizeClose = (a: number, b: number): boolean => Math.abs(a - b) <= Math.max(1, b * 0.01);

export const isHlsUrl = (url: string): boolean => /\.m3u8(?:[?#]|$)/i.test(url);

function usableLink(url: string | undefined, policy: LinkPolicy): boolean {
  if (typeof url !== 'string' || isHlsUrl(url)) return false;
  try {
    return policy(new URL(url));
  } catch {
    return false;
  }
}

export function isDownloadable(v: SourceView, policy: LinkPolicy = isAddonLinkUrl): boolean {
  if (v.client) return debrid().hasAny() && clientCopiesOf(v.stream).copies.length > 0;
  return usableLink(v.stream.url, policy);
}

export const langsOfView = (v: SourceView): string[] => (v.info ? [...v.info.languages] : []);

export function streamToSource(view: SourceView, t: ResolveTarget): DownloadSource {
  const copies = view.client ? clientCopiesOf(view.stream).copies : [];
  const addon = view.origins[0]?.name;
  const match: DownloadRef['match'] = {
    ...(view.stream.infoHash ? { infoHash: view.stream.infoHash.toLowerCase() } : {}),
    ...(typeof view.stream.fileIdx === 'number' ? { fileIdx: view.stream.fileIdx } : {}),
    ...(view.filename ? { filename: view.filename } : {}),
    ...(view.sizeBytes > 0 ? { size: view.sizeBytes } : {}),
    ...(addon ? { addon } : {}),
  };
  const ref: DownloadRef = {
    type: t.type,
    id: t.id,
    name: t.name,
    key: t.key,
    ...(t.season !== undefined ? { season: t.season } : {}),
    ...(t.episode !== undefined ? { episode: t.episode } : {}),
    match,
  };
  return {
    copies,
    ref,
    ...(t.season !== undefined || t.episode !== undefined ? { episode: { season: t.season, episode: t.episode } } : {}),
  };
}

export function findMatch(views: readonly SourceView[], m: DownloadRef['match']): SourceView | undefined {
  const sized = (v: SourceView): boolean => m.size === undefined || v.sizeBytes <= 0 || sizeClose(v.sizeBytes, m.size);
  if (m.infoHash) {
    const hit = views.find((v) => (v.stream.infoHash ?? '').toLowerCase() === m.infoHash
      && (m.fileIdx === undefined || v.stream.fileIdx === undefined || v.stream.fileIdx === m.fileIdx));
    if (hit) return hit;
  }
  if (m.filename) {
    const name = m.filename.toLowerCase();
    const hit = views.find((v) => v.filename.toLowerCase() === name && sized(v));
    if (hit) return hit;
  }
  if (m.addon && m.size !== undefined) {
    const addon = m.addon.toLowerCase();
    const hit = views.find((v) => (v.origins[0]?.name ?? '').toLowerCase() === addon && sized(v));
    if (hit) return hit;
  }
  return undefined;
}

const requestOf = (ref: DownloadRef): SourceRequest => ({
  type: ref.type,
  id: ref.id,
  name: ref.name,
  key: ref.key,
  season: ref.season ?? null,
  episode: ref.episode ?? null,
});

export function createStreamResolver(deps: StreamResolverDeps = {}): LinkResolver {
  const debridOf = deps.debrid ?? (() => debrid());
  const refresh = deps.refresh ?? refreshSources;
  const policy = deps.linkPolicy ?? isAddonLinkUrl;
  return {
    async resolve(src: DownloadSource, signal: AbortSignal): Promise<ResolvedFile> {
      if (src.copies.length > 0) return debridLinkResolver(debridOf()).resolve(src, signal);
      if (!src.ref) throw new DownloadError('content', false);
      let loaded: { views: readonly SourceView[] };
      try {
        loaded = await refresh(requestOf(src.ref));
      } catch (err) {
        throw new DownloadError('network', true, err);
      }
      if (signal.aborted) throw new DownloadError('cancelled', false);
      const view = findMatch(loaded.views.filter((v) => !v.client && usableLink(v.stream.url, policy)), src.ref.match);
      const url = view?.stream.url;
      if (!view || typeof url !== 'string') throw new DownloadError('content', false);
      return {
        url,
        ...(view.sizeBytes > 0 ? { size: view.sizeBytes } : {}),
        ...(view.filename ? { filename: view.filename } : {}),
      };
    },
  };
}
