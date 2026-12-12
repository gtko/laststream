/* Serveurs joignables sans internet : dossiers de l'ordinateur, Plex / Jellyfin / Emby / Kodi / partages du NAS sur le réseau
 * de la maison (adresse privée, `localhost`, nom en `.local`). Sert à l'accueil hors connexion : seuls leurs titres restent
 * proposés, avec les téléchargements. Un débrideur ou un serveur joint par une adresse publique a besoin d'internet. */

import { getIndex, getServers } from './store';
import type { IndexedTitle, MediaServer } from './types';

/** IPv4 privée (10/8, 172.16/12, 192.168/16), boucle locale ou lien local. */
function isPrivateV4(a: number, b: number): boolean {
  if (a === 10 || a === 127) return true;
  if (a === 192) return b === 168;
  if (a === 172) return b >= 16 && b <= 31;
  return a === 169 && b === 254;
}

/** IPv6 de la machine ou du réseau local (boucle, lien local, adresses uniques locales fc00::/7). */
const isLocalV6 = (host: string) => host === '::1' || host.startsWith('fe80:') || /^f[cd][0-9a-f]{2}:/.test(host);

/** Nom de machine du réseau local : sans point (« diskstation ») ou en .local / .lan / .home… */
const isLocalName = (host: string) => !host.includes('.') || /\.(local|lan|home|internal|localdomain|home\.arpa)$/.test(host);

function hostOf(url: string): string {
  try { return new URL(url).hostname.toLowerCase().replace(/^\[|\]$/g, ''); } catch { return ''; }
}

/** Hôte d'une adresse du réseau local (IPv4 privée, boucle locale, lien local IPv6, nom sans point ou en .local / .lan / .home). */
export function isLocalAddress(url: string): boolean {
  const host = hostOf(url);
  if (!host) return false;
  if (host === 'localhost') return true;
  const v4 = host.match(/^(\d{1,3})\.(\d{1,3})\.\d{1,3}\.\d{1,3}$/);
  if (v4) return isPrivateV4(Number(v4[1]), Number(v4[2]));
  if (host.includes(':')) return isLocalV6(host);
  return isLocalName(host);
}

/** Le serveur reste-t-il lisible sans internet ? Dossier : oui ; débrideur : non ; sinon une de ses adresses doit être locale. */
export function worksOffline(s: Pick<MediaServer, 'kind' | 'url' | 'uris' | 'enabled'>): boolean {
  if (!s.enabled) return false;
  if (s.kind === 'folder') return true;
  if (s.kind === 'debrid') return false;
  return [s.url, ...(s.uris ?? [])].some((u) => !!u && isLocalAddress(u));
}

/** Titres des serveurs lisibles sans internet, lus dans leurs index locaux (aucune requête réseau), sans doublon de clé. */
export async function offlineTitles(): Promise<IndexedTitle[]> {
  const out: IndexedTitle[] = [];
  const seen = new Set<string>();
  for (const s of getServers()) {
    if (!worksOffline(s)) continue;
    const idx = await getIndex(s.id).catch(() => null);
    for (const t of idx?.titles ?? []) {
      const k = t.tmdb ? t.type + ':' + t.tmdb : 'key:' + s.id + ':' + t.key;
      if (seen.has(k)) continue;
      seen.add(k);
      out.push(t);
    }
  }
  return out;
}
