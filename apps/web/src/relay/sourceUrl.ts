import { isPrivateHost } from '../player/skip';
import { parseDebridUrl } from '../sources/debrid/http';

export interface StreamSource {
  url?: unknown;
  infoHash?: unknown;
}

export function relayableUrl(mediaUrl: unknown, stream: StreamSource | null | undefined): string | null {
  if (typeof mediaUrl !== 'string' || !/^https?:\/\/\S+$/i.test(mediaUrl)) return null;
  if (parseDebridUrl(mediaUrl)) return mediaUrl;
  if (!stream || typeof stream !== 'object' || stream.infoHash) return null;
  if (typeof stream.url !== 'string' || stream.url !== mediaUrl) return null;
  let host: string;
  try {
    host = new URL(mediaUrl).hostname;
  } catch {
    return null;
  }
  return isPrivateHost(host) ? null : mediaUrl;
}
