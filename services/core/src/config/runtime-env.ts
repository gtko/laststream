import { resolve } from 'node:path';
import { runtimeEnv } from '../platform/index.js';

export function configuredUiDir(): string | undefined {
  const raw = runtimeEnv().get('LASTADDON_UI_DIR')?.trim();
  return raw ? resolve(raw) : undefined;
}

export const DEFAULT_STREAMING_SERVER = 'http://127.0.0.1:11470';
const LOCAL_HOSTNAMES: readonly string[] = ['localhost', '127.0.0.1', '[::1]'];

export function parseStreamingServer(raw: string): string {
  const message = 'LASTADDON_STREAMING_SERVER invalide : origine http(s) locale attendue (localhost, 127.0.0.1 ou [::1]), sans chemin';
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error(message);
  }
  const plainOrigin =
    (url.protocol === 'http:' || url.protocol === 'https:') &&
    LOCAL_HOSTNAMES.includes(url.hostname) &&
    url.username === '' &&
    url.password === '' &&
    (url.pathname === '/' || url.pathname === '') &&
    url.search === '' &&
    url.hash === '';
  if (!plainOrigin) throw new Error(message);
  return url.origin;
}

export function configuredStreamingServer(): string {
  const raw = runtimeEnv().get('LASTADDON_STREAMING_SERVER')?.trim();
  return parseStreamingServer(raw ? raw : DEFAULT_STREAMING_SERVER);
}

export function isSignupAllowed(): boolean {
  return runtimeEnv().get('LASTADDON_ALLOW_SIGNUP') === '1';
}

export function bootstrapToken(): string | undefined {
  const raw = runtimeEnv().get('LASTADDON_BOOTSTRAP_TOKEN')?.trim();
  return raw ? raw : undefined;
}

export const DEFAULT_ALLOWED_ORIGINS: readonly string[] = ['http://localhost:8089', 'http://localhost:8080'];

export function isPublicMode(): boolean {
  return runtimeEnv().get('LASTADDON_PUBLIC') === '1';
}

export function isTrustProxy(): boolean {
  return runtimeEnv().get('LASTADDON_TRUST_PROXY') === '1';
}

export function parsePublicUrl(raw: string): string {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error('LASTADDON_PUBLIC_URL invalide : URL absolue attendue (ex. https://addon.example.com)');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error('LASTADDON_PUBLIC_URL invalide : seuls les schémas http et https sont acceptés');
  }
  return `${url.origin}${url.pathname.replace(/\/+$/, '')}`;
}

export function configuredPublicUrl(): string | undefined {
  const raw = runtimeEnv().get('LASTADDON_PUBLIC_URL')?.trim();
  return raw ? parsePublicUrl(raw) : undefined;
}

export function assertStartupEnv(): void {
  const publicUrl = configuredPublicUrl();
  if (isPublicMode() && publicUrl === undefined) {
    throw new Error('LASTADDON_PUBLIC=1 exige LASTADDON_PUBLIC_URL (base publique du serveur, ex. https://addon.example.com)');
  }
}

export function allowedOrigins(): string[] {
  const raw = runtimeEnv().get('LASTADDON_ALLOWED_ORIGINS')?.trim();
  if (!raw) return [...DEFAULT_ALLOWED_ORIGINS];
  return raw
    .split(',')
    .map((origin) => origin.trim())
    .filter((origin) => origin !== '');
}

export function configuredProbeHosts(): ReadonlySet<string> {
  const raw = runtimeEnv().get('PROBE_HOSTS') ?? '';
  return new Set(
    raw
      .split(',')
      .map((host) => host.trim().toLowerCase())
      .filter((host) => host !== ''),
  );
}
