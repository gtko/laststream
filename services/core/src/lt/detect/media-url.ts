import { isLiteralSafe } from '../guard.js';

export const MIN_REPORT_DURATION = 60;
export const MAX_REPORT_DURATION = 86_400;

const MAX_URL_LENGTH = 4096;

export type LocalUrlPolicy = (url: URL) => boolean;

export const defaultLocalPolicy: LocalUrlPolicy = (url) =>
  url.protocol === 'http:' && url.hostname === '127.0.0.1' && url.port === '11470';

export function validateMediaUrl(raw: unknown, allowLocal: LocalUrlPolicy = defaultLocalPolicy): URL | null {
  if (typeof raw !== 'string' || raw.length === 0 || raw.length > MAX_URL_LENGTH) return null;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
  if (url.username !== '' || url.password !== '') return null;
  return allowLocal(url) || isLiteralSafe(url) ? url : null;
}
