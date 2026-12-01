/* Lien direct (LAST-1677) : l'adresse d'une vidéo (http/https) ou un lien magnet, lu tout de suite sans l'ajouter à la
 * médiathèque. Un magnet passe par le débrideur de « Ma médiathèque » (Real-Debrid, AllDebrid ou TorBox) : le fichier doit
 * déjà être en cache chez lui, sinon il est retiré du compte (même règle que les extensions). La lecture suit le chemin des
 * titres d'extension (`request.addon`) : progression rangée sous l'adresse, jamais mêlée aux fiches TMDB. */
import { createAllDebrid } from '../sources/debrid/alldebrid';
import { createHttp } from '../sources/debrid/http';
import { createRealDebrid } from '../sources/debrid/realdebrid';
import { createTorbox } from '../sources/debrid/torbox';
import { DebridError, normalizeHash } from '../sources/debrid/types';
import { normalizeDeviceStream } from '../sources/deviceFetch';
import { getServers } from './store';
import { debridLabel } from './debridLibrary';
import type { Stream } from '../data/stream';
import type { MediaServer } from './types';
import { t } from '../i18n';

export type DirectLink = { kind: 'url'; url: string; name: string } | { kind: 'magnet'; hash: string; name: string };

/** Lien collé → adresse http(s) d'une vidéo ou hash d'un magnet ; null si illisible. */
export function parseDirectLink(raw: string): DirectLink | null {
  const v = raw.trim();
  if (/^magnet:\?/i.test(v)) {
    const params = new URLSearchParams(v.slice(v.indexOf('?') + 1));
    const xt = params.getAll('xt').find((x) => /^urn:btih:/i.test(x));
    let hash = xt ? xt.slice(9) : '';
    // Hash en base 32 (32 caractères) → hexadécimal.
    if (/^[a-z2-7]{32}$/i.test(hash)) hash = base32ToHex(hash);
    const h = normalizeHash(hash);
    return h ? { kind: 'magnet', hash: h, name: params.get('dn')?.trim() || t('Lien magnet') } : null;
  }
  let u: URL;
  try { u = new URL(v); } catch { return null; }
  if (!/^https?:$/.test(u.protocol) || !u.hostname || u.username || u.password) return null;
  const file = decodeURIComponent(u.pathname.split('/').filter(Boolean).pop() ?? '') || u.hostname;
  return { kind: 'url', url: u.toString(), name: file };
}

function base32ToHex(s: string): string {
  const alpha = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = '';
  for (const c of s.toUpperCase()) bits += alpha.indexOf(c).toString(2).padStart(5, '0');
  let hex = '';
  for (let i = 0; i + 4 <= bits.length; i += 4) hex += parseInt(bits.slice(i, i + 4), 2).toString(16);
  return hex;
}

/** Débrideurs de « Ma médiathèque » actifs, dans l'ordre de la liste. */
export const linkDebrids = (): MediaServer[] => getServers().filter((s) => s.kind === 'debrid' && s.enabled && s.token);

/** Lien d'un magnet par le premier débrideur qui l'a en cache. Lève un message lisible sinon. */
async function resolveMagnet(hash: string): Promise<{ url: string; name: string; size: number }> {
  const servers = linkDebrids();
  if (!servers.length) throw new Error(t('Un lien magnet se lit avec un débrideur : ajoute Real-Debrid, AllDebrid ou TorBox à ta médiathèque.'));
  let lastAccount = '';
  for (const sv of servers) {
    const p = sv.debrid ?? 'realdebrid';
    const http = createHttp(p === 'alldebrid' ? 'fetch-first' : 'native-first');
    const provider = p === 'alldebrid' ? createAllDebrid({ apiKey: sv.token, http }) : p === 'torbox' ? createTorbox({ apiKey: sv.token, http }) : createRealDebrid({ apiKey: sv.token, http });
    try {
      const link = await provider.resolve(hash, {});
      return { url: link.url, name: link.filename, size: link.size };
    } catch (err) {
      if (err instanceof DebridError && err.kind === 'account') lastAccount = debridLabel(p);
    }
  }
  throw new Error(lastAccount
    ? t('{kind} refuse ce lien : vérifie ton compte, puis réessaie.', { kind: lastAccount })
    : t('Ce magnet n’est pas prêt chez ton débrideur : il n’est lu que s’il est déjà en cache.'));
}

/** Source prête à lire pour un lien (le magnet est débloqué d'abord). Lève une erreur au message lisible. */
export async function directStream(link: DirectLink): Promise<{ stream: Stream; name: string }> {
  const got = link.kind === 'magnet' ? await resolveMagnet(link.hash) : { url: link.url, name: link.name, size: 0 };
  const label = t('Lien direct');
  const stream = normalizeDeviceStream({ name: label, title: got.name, url: got.url, behaviorHints: { filename: got.name, ...(got.size ? { videoSize: got.size } : {}) } }, label);
  if (!stream) throw new Error(t('Lien illisible.'));
  delete stream.viaDevice;
  return { stream, name: got.name };
}

/** Clé stable d'un lien (progression, reprise) : quelques caractères dérivés de l'adresse ou du hash. */
export function linkKey(link: DirectLink): string {
  const s = link.kind === 'magnet' ? link.hash : link.url;
  let h = 5381;
  for (let i = 0; i < s.length; i += 1) h = ((h << 5) + h + s.charCodeAt(i)) >>> 0;
  return h.toString(36);
}
