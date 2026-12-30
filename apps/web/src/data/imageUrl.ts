import { shareBase } from './shareBase';

export const IMAGE_HOSTS: readonly string[] = [
  'image.tmdb.org',
  'assets.fanart.tv',
  'images.metahub.space',
  'episodes.metahub.space',
  'live.metahub.space',
];

const HTTPS_SHAPE = /^https:\/\/[^\s"'<>\\]+$/;

function serverImageOrigin(): string {
  try {
    const url = new URL(shareBase());
    return url.protocol === 'https:' ? url.origin : '';
  } catch {
    return '';
  }
}

export function safeImageUrl(value: unknown, server: string = serverImageOrigin()): string {
  if (typeof value !== 'string' || !HTTPS_SHAPE.test(value)) return '';
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return '';
  }
  if (url.username !== '' || url.password !== '') return '';
  const origin = url.origin;
  const hosted = IMAGE_HOSTS.some((host) => origin === 'https://' + host);
  return hosted || (server !== '' && origin === server) ? value : '';
}
