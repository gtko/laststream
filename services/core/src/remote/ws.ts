import { allowedOrigins } from '../config/runtime-env.js';
import { type SharedLimits, sharedLimiterFor } from '../rate-limit-shared.js';
import { refusedSocket } from '../party/refuse.js';
import { REMOTE_TOKEN_HEADER, type RemoteBackend } from './backend.js';
import { REMOTE_CLOSE, REMOTE_WS_PATH, TOKEN } from './protocol.js';

const json = (status: number, body: unknown): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });

/** Mises à niveau par minute et par IP, avant toute vérification ; au-delà : 429. */
const ipUpgrades = sharedLimiterFor('remoteUpgrade', 60, 60_000);

/**
 * Connexion WebSocket d'un appairage de télécommande : GET /remote/<id>/ws?t=<jeton de l'écran ou du téléphone>. Traitée
 * avant l'application Hono (une réponse 101 ne traverse aucun middleware). Vérifie l'origine et la forme du jeton, puis
 * transmet la mise à niveau au Durable Object, le jeton dans un en-tête interne (retiré de l'URL) : c'est le DO qui le
 * compare aux empreintes qu'il garde.
 */
export async function handleRemoteWs(
  request: Request,
  options: { remote: RemoteBackend | undefined; ip: string | undefined; shared?: SharedLimits },
): Promise<Response> {
  const url = new URL(request.url);
  const match = REMOTE_WS_PATH.exec(url.pathname);
  if (match === null) return json(404, { error: 'not_found' });
  if (options.remote === undefined) return json(501, { error: 'remote_unavailable' });
  if (request.method !== 'GET' || request.headers.get('upgrade')?.toLowerCase() !== 'websocket') return json(426, { error: 'upgrade_required' });
  const origin = request.headers.get('origin');
  if (origin !== null && !allowedOrigins().includes(origin) && origin !== url.origin) return json(403, { error: 'origin_forbidden' });
  const verdict = await ipUpgrades(options.shared, `ip:${options.ip ?? 'inconnu'}`);
  if (!verdict.allowed) return json(429, { error: 'rate_limited' });
  const token = url.searchParams.get('t') ?? '';
  if (!TOKEN.test(token)) return refusedSocket(REMOTE_CLOSE.unauthorized, 'unauthorized');
  const headers = new Headers(request.headers);
  headers.set(REMOTE_TOKEN_HEADER, token);
  const forwarded = new URL(url);
  forwarded.searchParams.delete('t');
  return options.remote.room(match[1] ?? '').fetch(new Request(forwarded.toString(), { method: 'GET', headers }));
}
