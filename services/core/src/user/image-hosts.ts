const IMAGE_HOSTS: readonly string[] = [
  'image.tmdb.org',
  'assets.fanart.tv',
  'images.metahub.space',
  'episodes.metahub.space',
  'live.metahub.space',
];

export function isAllowedImageUrl(value: string): boolean {
  if (value.length > 2048 || /\p{Cc}/u.test(value)) return false;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  return url.protocol === 'https:' && url.username === '' && url.password === '' && url.port === '' && IMAGE_HOSTS.includes(url.hostname);
}
