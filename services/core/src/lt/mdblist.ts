import { LtError, type LtContext } from './context.js';
import { mdblistAdmission, mdblistOpenBreaker } from './mdblist-guard.js';
import { ratingsTtlFor } from './meta-policy.js';
import { MdbRateLimited, mdblistFetch, mdblistTarget, type MdbRatings } from './providers.js';

/**
 * Notes MDBList derrière la clé de serveur partagée par tous les comptes (quota quotidien limité). Couches, dans l'ordre :
 * 1. cache mémoire de l'instance, qui regroupe aussi les requêtes simultanées pour un même titre ;
 * 2. cache persistant (KV) des notes par titre : 1 h pour un titre sorti depuis moins de 30 jours, 1 jour jusqu'à 6 mois,
 *    30 jours au-delà (ratingsTtlFor, la même durée que la couche « notes » de la fiche serveur) ;
 * 3. cache négatif court d'un échec amont (2 min, 10 min pour un titre inconnu) ;
 * 4. disjoncteur global (KV) après un 429 : plus aucun appel amont jusqu'à la remise à zéro annoncée par MDBList
 *    (1 h par défaut, bornée à 24 h), la réponse reste un 200 « indisponible temporairement » ;
 * 5. budget quotidien global (jour UTC, remise à zéro à 00:00 UTC) : au-delà, même réponse dégradée, jusqu'à minuit ;
 * 6. limite de débit globale des appels sortants (binding partagé), même réponse dégradée quand elle est atteinte.
 */

const NEGATIVE_SECONDS = 120;
const NEGATIVE_NOT_FOUND_SECONDS = 600;

export interface MdbResponse extends MdbRatings {
  /** Vrai quand les notes sont momentanément indisponibles (quota ou limite de débit) : les notes sont alors nulles. */
  unavailable?: true;
  /** Secondes avant un nouvel essai utile (réponse indisponible seulement). */
  retryAfter?: number;
  /** Échéance (ms epoch) des notes en cache : le client et la fiche serveur s'y calent pour afficher partout la même note. */
  expiresAt?: number;
}

const EMPTY: MdbRatings = {
  ratings: { imdb: null, rottentomatoes: null, rottentomatoes_audience: null, metacritic: null, letterboxd: null, tmdb: null, trakt: null },
  score: null,
};

const degraded = (retryAfterMs: number): MdbResponse => ({ ...EMPTY, unavailable: true, retryAfter: Math.max(1, Math.ceil(retryAfterMs / 1000)) });

/** Durée de conservation (secondes) des notes d'un titre selon sa date de sortie (voir ratingsTtlFor). */
export function ratingsTtlSeconds(released: string | null, now: number = Date.now()): number {
  return Math.round(ratingsTtlFor(released, now) / 1000);
}

function isRatings(value: unknown): value is MdbRatings {
  return typeof value === 'object' && value !== null && 'ratings' in value && 'score' in value;
}

/** Cache mémoire de l'instance : 5 minutes au plus, jamais au-delà de l'échéance du KV (sinon une instance resservirait d'anciennes notes). */
function memoryFor(expiresAt: number | undefined): number {
  if (typeof expiresAt !== 'number') return 5 * 60e3;
  return Math.max(1000, Math.min(5 * 60e3, expiresAt - Date.now()));
}

interface Loaded {
  body: MdbResponse;
  memoryMs: number;
}

async function load(ctx: LtContext, apiKey: string, type: string, id: string, kvKey: string): Promise<Loaded> {
  const kv = ctx.state.mdbKv;
  const stored = await kv.get(`r2:${kvKey}`).catch(() => undefined);
  if (stored !== undefined) {
    try {
      const parsed: unknown = JSON.parse(stored);
      if (isRatings(parsed)) return { body: parsed, memoryMs: memoryFor((parsed as MdbResponse).expiresAt) };
    } catch {
      /* entrée illisible : rechargée */
    }
  }
  const failed = await kv.get(`n:${kvKey}`).catch(() => undefined);
  if (failed !== undefined) throw new LtError(502, failed, 'mdblist', 'mdblist');
  const refusal = await mdblistAdmission(ctx);
  if (refusal !== undefined) return { body: degraded(refusal.waitMs), memoryMs: refusal.memoryMs };
  try {
    const { ratings, released } = await mdblistFetch(ctx, apiKey, type, id);
    const seconds = ratingsTtlSeconds(released);
    const body: MdbResponse = { ...ratings, expiresAt: Date.now() + seconds * 1000 };
    await kv.set(`r2:${kvKey}`, JSON.stringify(body), seconds).catch(() => undefined);
    return { body, memoryMs: memoryFor(body.expiresAt) };
  } catch (err) {
    if (err instanceof MdbRateLimited) {
      const opened = await mdblistOpenBreaker(ctx, err.retryAfterMs);
      return { body: degraded(opened.waitMs), memoryMs: opened.memoryMs };
    }
    if (err instanceof LtError && err.status !== 404 && err.code !== 'upstream_401' && err.code !== 'upstream_403') {
      await kv.set(`n:${kvKey}`, err.code, err.code === 'upstream_404' ? NEGATIVE_NOT_FOUND_SECONDS : NEGATIVE_SECONDS).catch(() => undefined);
    }
    throw err;
  }
}

/**
 * Notes d'un titre. Ne lève jamais pour un quota : renvoie alors un 200 avec `unavailable: true`. Les autres échecs
 * amont (404, 5xx, injoignable) lèvent l'erreur habituelle et sont mémorisés brièvement.
 */
export async function mdblistCached(ctx: LtContext, apiKey: string, type: string, id: string): Promise<MdbResponse> {
  const target = mdblistTarget(type, id);
  const kvKey = `${target.source}:${target.mdbType}:${target.id}`;
  const loaded = await ctx.state.cache.get<Loaded>(
    `mdbx:${kvKey}`,
    (value) => value.memoryMs,
    () => load(ctx, apiKey, type, id, kvKey),
  );
  return loaded.body;
}

/**
 * Notes de la fiche serveur, lues dans le même cache que la route `mdblist` (KV partagé) pour que la fiche, le bandeau
 * d'accueil et les aperçus affichent la même note. Notes momentanément indisponibles : lève (la fiche garde les siennes).
 */
export async function sharedRatings(ctx: LtContext, apiKey: string, type: string, id: string): Promise<{ ratings: MdbRatings; expiresAt?: number }> {
  const got = await mdblistCached(ctx, apiKey, type, id);
  if (got.unavailable === true) throw new LtError(503, 'mdblist_unavailable', 'mdblist');
  return { ratings: { ratings: got.ratings, score: got.score }, ...(got.expiresAt === undefined ? {} : { expiresAt: got.expiresAt }) };
}

/** Durée de la couche « notes » calée sur l'échéance du cache commun (une minute au moins), ou undefined sans échéance connue. */
export function sharedTtl(expiresAt: number | undefined, now: number): number | undefined {
  return expiresAt !== undefined && expiresAt > now ? Math.max(60e3, expiresAt - now) : undefined;
}
