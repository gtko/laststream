import { avUsable } from './avSupport';
import { isIOS } from './appDownload';
import { isAndroidApp } from '../data/config';
import { getExternalPlayer } from '../data/prefs';
import { connectShell, isShellEnvironment } from './shell';
import { t as tr } from '../i18n';

export type Platform = 'ios' | 'android-app' | 'shell' | 'web-android' | 'web';

export interface PlayerOption { id: string; label: string; disabled?: boolean; hint?: string }

export type LaunchPlan =
  | { kind: 'href'; href: string }
  | { kind: 'shell'; method: 'play-external'; params: string }
  | { kind: 'm3u'; content: string; filename: string }
  | { kind: 'plugin'; url: string; title: string }
  | { kind: 'unsupported' };

interface Scheme { id: string; label: string; build(url: string, title: string): string }

const SCHEMES: readonly Scheme[] = [
  { id: 'vlc', label: 'VLC', build: (url) => `vlc-x-callback://x-callback-url/stream?url=${encodeURIComponent(url)}` },
  { id: 'infuse', label: 'Infuse', build: (url) => `infuse://x-callback-url/play?url=${encodeURIComponent(url)}` },
  { id: 'outplayer', label: tr('Outplayer'), build: (url) => `outplayer://${url}` },
  { id: 'nplayer', label: 'nPlayer', build: (url) => `nplayer-${url}` },
  { id: 'vidhub', label: 'VidHub', build: (url) => `open-vidhub://x-callback-url/open?url=${encodeURIComponent(url)}` },
  { id: 'senplayer', label: 'SenPlayer', build: (url) => `SenPlayer://x-callback-url/play?url=${encodeURIComponent(url)}` },
];

interface CapacitorWindow {
  isPluginAvailable?: (name: string) => boolean;
  Plugins?: Record<string, { open?: (options: { url: string; title: string }) => unknown } | undefined>;
}

function capacitorWindow(): CapacitorWindow | undefined {
  try { return (window as unknown as { Capacitor?: CapacitorWindow }).Capacitor; } catch { return undefined; }
}

function hasAndroidPlugin(): boolean {
  try { return capacitorWindow()?.isPluginAvailable?.('ExternalPlayer') === true; } catch { return false; }
}

export function detectPlatform(): Platform {
  if (isShellEnvironment()) return 'shell';
  if (isAndroidApp()) return 'android-app';
  if (isIOS()) return 'ios';
  const ua = typeof navigator === 'undefined' ? '' : navigator.userAgent;
  return /android/i.test(ua) ? 'web-android' : 'web';
}

export function playerOptions(platform: Platform): PlayerOption[] {
  switch (platform) {
    case 'ios':
      return [
        { id: 'auto', label: tr('Intégré, sinon lecteur externe') },
        { id: 'builtin', label: tr('Intégré (Safari)') },
        ...SCHEMES.map(({ id, label }) => ({ id, label })),
      ];
    case 'shell':
      return [
        { id: 'builtin', label: tr('Intégré (mpv)') },
        { id: 'vlc', label: 'VLC' },
        { id: 'system', label: tr('Lecteur par défaut du système') },
      ];
    case 'android-app': {
      const plugin = hasAndroidPlugin();
      const chooser: PlayerOption = { id: 'chooser', label: tr('Autre application…'), disabled: !plugin };
      if (!plugin) chooser.hint = tr('Nécessite la mise à jour de l’app');
      return [{ id: 'builtin', label: tr('Intégré (mpv)') }, chooser];
    }
    case 'web-android':
      return [
        { id: 'builtin', label: tr('Intégré') },
        { id: 'intent', label: tr('Autre application') },
        { id: 'm3u', label: tr('Télécharger une playlist (.m3u)') },
      ];
    case 'web':
      return [
        { id: 'builtin', label: tr('Intégré') },
        { id: 'm3u', label: tr('Télécharger une playlist (.m3u)') },
      ];
  }
}

export const defaultPlayer = (platform: Platform): string => (platform === 'ios' ? 'auto' : 'builtin');

export function currentPlayer(platform: Platform = detectPlatform()): string {
  const id = getExternalPlayer();
  return playerOptions(platform).some((o) => o.id === id && !o.disabled) ? id : defaultPlayer(platform);
}

export const isExternalChoice = (id: string): boolean => id !== 'builtin' && id !== 'auto';

interface ExternalSourceInfo { stream?: { url?: string | null } | null; filename?: string; badContainer?: string }

export function iosNeedsExternal(v: ExternalSourceInfo, url: string = v.stream?.url || ''): boolean {
  return !!v.badContainer || looksUnplayableOnIOS(url, v.filename || url);
}

export function externalSourceRule(platform: Platform = detectPlatform(), playerId: string = currentPlayer(platform)): (() => boolean) | null {
  if ((platform === 'ios' && playerId === 'auto' && !avUsable()) || isExternalChoice(playerId)) return () => true;
  return null;
}

export function buildM3u(url: string, title: string): string {
  return `#EXTM3U\n#EXTINF:-1,${title.replace(/[\r\n]+/g, ' ')}\n${url.replace(/[\r\n]+/g, '')}\n`;
}

function fileBase(title: string): string {
  return title.replace(/[\\/:*?"<>|\r\n]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120) || 'lecture';
}

const M3U_DATA_URI_PREFIX = 'data:application/octet-stream;charset=utf-8;base64,';
const m3uDataUri = (m3u: string): string =>
  M3U_DATA_URI_PREFIX + btoa(String.fromCharCode(...new TextEncoder().encode(m3u)));

function intentHref(url: string, title: string): string {
  const [bare = ''] = url.split('#');
  const m = /^(https?):\/\//i.exec(bare);
  const scheme = m?.[1]?.toLowerCase() ?? 'https';
  const rest = m ? bare.slice(m[0].length) : bare;
  return `intent://${rest}#Intent;scheme=${scheme};type=video/*;S.title=${encodeURIComponent(title)};end`;
}

export function planLaunch(playerId: string, url: string, title: string, platform: Platform = detectPlatform()): LaunchPlan {
  if (playerId === 'm3u') return { kind: 'm3u', content: buildM3u(url, title), filename: `${fileBase(title)}.m3u` };
  if (platform === 'shell') {
    if (playerId === 'vlc') return { kind: 'shell', method: 'play-external', params: `vlc://${url}` };
    if (playerId === 'system') return { kind: 'shell', method: 'play-external', params: m3uDataUri(buildM3u(url, title)) };
    return { kind: 'unsupported' };
  }
  if (platform === 'ios') {
    const scheme = SCHEMES.find((s) => s.id === playerId);
    return scheme ? { kind: 'href', href: scheme.build(url, title) } : { kind: 'unsupported' };
  }
  if (platform === 'android-app' && playerId === 'chooser') return { kind: 'plugin', url, title };
  if (platform === 'web-android' && playerId === 'intent') return { kind: 'href', href: intentHref(url, title) };
  return { kind: 'unsupported' };
}

function downloadText(content: string, filename: string): void {
  const objectUrl = URL.createObjectURL(new Blob([content], { type: 'audio/x-mpegurl' }));
  const a = document.createElement('a');
  a.href = objectUrl;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
}

function openWithPlugin(url: string, title: string): boolean {
  try {
    const plugin = capacitorWindow()?.Plugins?.ExternalPlayer;
    if (!plugin || typeof plugin.open !== 'function') return false;
    void Promise.resolve(plugin.open({ url, title })).catch(() => undefined);
    return true;
  } catch { return false; }
}

export function launch(plan: LaunchPlan): boolean {
  switch (plan.kind) {
    case 'href':
      window.location.href = plan.href;
      return true;
    case 'shell':
      if (!isShellEnvironment()) return false;
      void connectShell().then((t) => { t?.send(plan.method, plan.params); });
      return true;
    case 'm3u':
      downloadText(plan.content, plan.filename);
      return true;
    case 'plugin':
      return openWithPlugin(plan.url, plan.title);
    case 'unsupported':
      return false;
  }
}

const UNPLAYABLE_EXT = /\.(mkv|avi|wmv|flv|ts|m2ts)$/i;

export function looksUnplayableOnIOS(url: string, name: string): boolean {
  const path = (url.split(/[?#]/)[0] ?? '').replace(/^[a-z][a-z0-9+.-]*:\/\/[^/]*/i, '');
  return UNPLAYABLE_EXT.test(path) || UNPLAYABLE_EXT.test(name) || /\bmkv\b/i.test(name);
}
