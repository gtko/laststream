const IPV4 = /^\d{1,3}(\.\d{1,3}){3}$/;
const LOCAL_SUFFIXES = ['.local', '.internal', '.localhost'];

export function isAddonLinkUrl(url: URL): boolean {
  if (url.protocol !== 'https:') return false;
  const host = url.hostname.toLowerCase().replace(/\.$/, '');
  if (host === '') return false;
  if (host.startsWith('[') || host.includes(':')) return false;
  if (IPV4.test(host)) return false;
  if (host === 'localhost' || LOCAL_SUFFIXES.some((suffix) => host.endsWith(suffix))) return false;
  return host.includes('.');
}

export function isNativeLinkUrl(url: URL): boolean {
  if (!isAddonLinkUrl(url)) return false;
  if (url.username !== '' || url.password !== '') return false;
  return url.port === '' || url.port === '443';
}
