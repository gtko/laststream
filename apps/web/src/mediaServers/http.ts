/* Transport vers les serveurs de médias, toujours depuis l'appareil :
 *  - app ordinateur : pont `native-media-http` (sans CORS ni blocage du http sur le réseau local) ;
 *  - app Android : CapacitorHttp (natif) ;
 *  - navigateur : fetch (le serveur doit répondre en https avec CORS : Plex le fait, Jellyfin et Emby aussi par défaut).
 * Rien n'est journalisé : ni adresse, ni jeton. */
import { browserFetchHttp, capacitorHttp, jsonOf, nativeKind, shellHttp, type HttpFn, type HttpRequest } from '../sources/debrid/http';
import { MediaServerError } from './types';
import { shellMediaSupported } from './shellCall';
import { t } from '../i18n';

const MEDIA_HTTP_COMMAND = 'native-media-http';

let override: HttpFn | null = null;
/** Tests : remplace le transport. */
export function setMediaHttp(fn: HttpFn | null): void { override = fn; }

async function transport(): Promise<HttpFn> {
  if (override) return override;
  const kind = nativeKind();
  // App ordinateur trop ancienne pour le pont des serveurs de médias : fetch de la page (https avec CORS seulement).
  if (kind === 'shell') return (await shellMediaSupported()) ? shellHttp(undefined, MEDIA_HTTP_COMMAND) : browserFetchHttp();
  if (kind === 'capacitor') return capacitorHttp();
  return browserFetchHttp();
}

/** Navigateur sur une page https : une adresse http est bloquée (contenu mixte). */
export function mixedContentBlocked(url: string): boolean {
  if (nativeKind() !== null) return false;
  try {
    return typeof location !== 'undefined' && location.protocol === 'https:' && new URL(url).protocol === 'http:';
  } catch {
    return false;
  }
}

/** GET/POST JSON ; lève `MediaServerError` (réseau, refus, réponse illisible). */
export async function mediaJson(url: string, init: Omit<HttpRequest, 'url'> = {}): Promise<unknown> {
  if (mixedContentBlocked(url)) throw new MediaServerError('unsupported', t('Un navigateur ne peut pas joindre une adresse http : utilise l’adresse https du serveur, ou l’app ordinateur ou Android.'));
  let res;
  try {
    res = await (await transport())({ timeoutMs: 20_000, ...init, url, headers: { Accept: 'application/json', ...(init.headers ?? {}) } });
  } catch {
    throw new MediaServerError('network', t('Serveur injoignable depuis cet appareil.'));
  }
  if (res.status === 401 || res.status === 403) throw new MediaServerError('denied', t('Le serveur a refusé l’accès (identifiants ou autorisation).'));
  if (res.status < 200 || res.status >= 300) throw new MediaServerError('other', t('Réponse inattendue du serveur (HTTP {status}).', { status: res.status }));
  const body = jsonOf(res);
  if (body === undefined) throw new MediaServerError('other', t('Réponse illisible du serveur.'));
  return body;
}

/** Adresse saisie → adresse de base : schéma ajouté (http), barre finale retirée. Vide si invalide. */
export function normalizeServerUrl(raw: string): string {
  const v = raw.trim();
  if (!v || (/^[a-z][a-z0-9+.-]*:\/\//i.test(v) && !/^https?:\/\//i.test(v))) return '';
  const withScheme = /^https?:\/\//i.test(v) ? v : 'http://' + v;
  try {
    const u = new URL(withScheme);
    if (!/^https?:$/.test(u.protocol) || !u.hostname) return '';
    u.hash = '';
    u.search = '';
    return (u.origin + u.pathname).replace(/\/+$/, '').replace(/\/web(\/index\.html)?$/i, '');
  } catch {
    return '';
  }
}
