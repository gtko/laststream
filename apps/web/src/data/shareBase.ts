import { isAndroidApp, PUBLIC_BASE } from './config';
import { getServedOrigin } from './serverMode';

export function shareBase(): string {
  const served = getServedOrigin();
  if (served) return served;
  if (!isAndroidApp() && /^https?:$/.test(location.protocol)) return location.origin;
  return PUBLIC_BASE;
}
