export const USER_AGENT_MAX_LENGTH = 200;

export function storedUserAgent(raw: string | null | undefined): string | null {
  const trimmed = raw?.trim() ?? '';
  return trimmed === '' ? null : trimmed.slice(0, USER_AGENT_MAX_LENGTH);
}

function operatingSystem(ua: string): string | null {
  if (/Android/i.test(ua)) return 'Android';
  if (/iPad/.test(ua)) return 'iPad';
  if (/iPhone|iPod/.test(ua)) return 'iPhone';
  if (/Windows/.test(ua)) return 'Windows';
  if (/Macintosh|Mac OS X/.test(ua)) return 'macOS';
  if (/CrOS/.test(ua)) return 'ChromeOS';
  if (/Linux/.test(ua)) return 'Linux';
  return null;
}

function browser(ua: string): string | null {
  if (/SamsungBrowser\//.test(ua)) return 'Samsung Internet';
  if (/Edg(?:e|A|iOS)?\//.test(ua)) return 'Edge';
  if (/OPR\/|Opera/.test(ua)) return 'Opera';
  if (/Firefox\/|FxiOS\//.test(ua)) return 'Firefox';
  if (/CriOS\/|Chrome\/|Chromium\//.test(ua)) return 'Chrome';
  if (/Safari\//.test(ua)) return 'Safari';
  return null;
}

export function deviceLabel(userAgent: string | null | undefined): string | null {
  if (userAgent === null || userAgent === undefined || userAgent.trim() === '') return null;
  const os = operatingSystem(userAgent);
  const app = /laststream/i.test(userAgent) ? (/desktop/i.test(userAgent) ? 'Laststream Desktop' : 'Application Laststream') : null;
  const what = app ?? browser(userAgent);
  const parts = [os, what].filter((part): part is string => part !== null);
  return parts.length === 0 ? null : parts.join(' · ');
}
