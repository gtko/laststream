import type { DebridManager } from '../sources/debridClient';
import type { DownloadSource, LinkResolver, ResolvedFile } from './types';

export function debridLinkResolver(dm: Pick<DebridManager, 'resolve'>): LinkResolver {
  return {
    async resolve(src: DownloadSource, signal: AbortSignal): Promise<ResolvedFile> {
      const link = await dm.resolve(src.copies, src.episode ?? {}, signal, { skipShared: true, skipPublish: true });
      return { url: link.url, size: link.size, filename: link.filename };
    },
  };
}
