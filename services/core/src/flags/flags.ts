import { runtimeEnv } from '../platform/index.js';

/**
 * Interrupteurs de fonctions (feature flags) pilotés depuis PostHog, sans release : le serveur les lit pour tout le
 * service (identifiant fixe, pas de ciblage par personne), les applique lui-même (inscription, accès) et les sert aux
 * apps et au site sur GET /flags.
 *
 * - `beta` : phase bêta. Accès sans abonnement, tarifs masqués. L'inscription reste sur invitation (billet ou clé bêta).
 * - `tarifs` : prix et paiement visibles (site, encart de l'app). Sans effet tant que `beta` est actif.
 * - `inscription-libre` : inscription sans billet ni clé d'invitation.
 * - `youtube-twitch` : chaînes YouTube et Twitch suivies (source, rangées de l'accueil, lecteurs officiels, mode TV). Coupé :
 *   tout est masqué dans l'app et les routes lt/channels répondent 404.
 *
 * Réglages : POSTHOG_KEY (clé de projet phc_…, publique par nature), POSTHOG_HOST (https://eu.i.posthog.com par défaut).
 * Sans clé, ou si PostHog ne répond pas et qu'aucune valeur n'a encore été lue : LASTADDON_BETA=1 et LASTADDON_TARIFS=1
 * et LASTADDON_OPEN_SIGNUP=1 et LASTADDON_CHAINES=1 donnent les valeurs de repli (coupés sinon). Un serveur auto-hébergé sans clé garde donc son comportement habituel.
 */
export interface FeatureFlags {
  beta: boolean;
  tarifs: boolean;
  inscriptionLibre: boolean;
  chaines: boolean;
}

/** Clé de chaque flag dans PostHog. */
const FLAG_KEYS: Readonly<Record<keyof FeatureFlags, string>> = { beta: 'beta', tarifs: 'tarifs', inscriptionLibre: 'inscription-libre', chaines: 'youtube-twitch' };

export interface PosthogSettings {
  key: string;
  host: string;
}

/** Durée de validité d'une lecture : une bascule dans PostHog s'applique en une minute au plus. */
const FLAGS_TTL_MS = 60_000;
/** Après un échec, nouvel essai au bout de 15 s (la dernière valeur connue reste servie). */
const RETRY_MS = 15_000;
const TIMEOUT_MS = 1_500;
const DEFAULT_HOST = 'https://eu.i.posthog.com';
/** Identifiant de l'évaluation : les flags du service ne ciblent personne, ils valent pour tous. */
const SERVER_DISTINCT_ID = 'laststream-server';

function env(name: string): string | undefined {
  const raw = runtimeEnv().get(name)?.trim();
  return raw ? raw : undefined;
}

/** Clé et hôte PostHog, ou undefined si PostHog n'est pas configuré (clé absente ou invalide, hôte non https). */
export function posthogSettings(): PosthogSettings | undefined {
  const key = env('POSTHOG_KEY');
  if (key === undefined || !/^phc_[A-Za-z0-9]{20,64}$/.test(key)) return undefined;
  const rawHost = env('POSTHOG_HOST') ?? DEFAULT_HOST;
  try {
    const url = new URL(rawHost);
    if (url.protocol !== 'https:') return undefined;
    return { key, host: url.origin };
  } catch {
    return undefined;
  }
}

/** Valeurs de repli (variables d'environnement). */
function defaultFlags(): FeatureFlags {
  return { beta: env('LASTADDON_BETA') === '1', tarifs: env('LASTADDON_TARIFS') === '1', inscriptionLibre: env('LASTADDON_OPEN_SIGNUP') === '1', chaines: env('LASTADDON_CHAINES') === '1' };
}

let cache: { flags: FeatureFlags; until: number } | undefined;
let inflight: Promise<FeatureFlags> | undefined;

/** Valeurs en vigueur (lecture synchrone) : dernière lecture PostHog, sinon le repli. */
export function currentFlags(): FeatureFlags {
  return cache?.flags ?? defaultFlags();
}

/** Valeur d'un flag dans la réponse de /flags (v2 : `flags.<clé>.enabled`, ancien format : `featureFlags.<clé>`). */
function readFlag(body: Record<string, unknown>, key: string): boolean | undefined {
  const v2 = body.flags;
  if (v2 !== null && typeof v2 === 'object') {
    const entry = (v2 as Record<string, unknown>)[key];
    if (entry !== null && typeof entry === 'object' && typeof (entry as { enabled?: unknown }).enabled === 'boolean') {
      return (entry as { enabled: boolean }).enabled;
    }
  }
  const legacy = body.featureFlags;
  if (legacy !== null && typeof legacy === 'object') {
    const value = (legacy as Record<string, unknown>)[key];
    if (typeof value === 'boolean') return value;
    if (typeof value === 'string') return value.length > 0; // variante d'un flag multivarié : actif
  }
  return undefined;
}

/**
 * Lit les flags chez PostHog. Un flag absent de la réponse est coupé (supprimé ou désactivé), sauf si PostHog signale
 * une erreur de calcul : la valeur précédente est alors gardée. Lève si la requête échoue.
 */
export async function fetchFlags(settings: PosthogSettings, previous: FeatureFlags, fetchFn: typeof fetch = fetch): Promise<FeatureFlags> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const res = await fetchFn(settings.host + '/flags/?v=2', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ api_key: settings.key, distinct_id: SERVER_DISTINCT_ID }),
      signal: controller.signal,
    });
    if (!res.ok) throw new Error('posthog_flags_' + res.status);
    const body = (await res.json()) as unknown;
    if (body === null || typeof body !== 'object') throw new Error('posthog_flags_body');
    const record = body as Record<string, unknown>;
    const partial = record.errorsWhileComputingFlags === true;
    const next = { ...previous };
    for (const [name, key] of Object.entries(FLAG_KEYS) as [keyof FeatureFlags, string][]) {
      const value = readFlag(record, key);
      if (value !== undefined) next[name] = value;
      else if (!partial) next[name] = false;
    }
    return next;
  } finally {
    clearTimeout(timer);
  }
}

async function refresh(settings: PosthogSettings, fetchFn: typeof fetch, now: () => number): Promise<FeatureFlags> {
  const previous = currentFlags();
  try {
    const flags = await fetchFlags(settings, previous, fetchFn);
    cache = { flags, until: now() + FLAGS_TTL_MS };
  } catch {
    // PostHog injoignable : on garde la dernière valeur connue (ou le repli) et on réessaie bientôt.
    cache = { flags: previous, until: now() + RETRY_MS };
  }
  return cache.flags;
}

/**
 * S'assure que les flags sont lus. Première lecture : attendue (1,5 s au plus). Ensuite, une lecture périmée est
 * renouvelée en arrière-plan : la requête en cours n'attend jamais PostHog.
 */
export async function ensureFlags(fetchFn: typeof fetch = fetch, now: () => number = Date.now): Promise<FeatureFlags> {
  const settings = posthogSettings();
  if (settings === undefined) return currentFlags();
  if (cache !== undefined && cache.until > now()) return cache.flags;
  inflight ??= refresh(settings, fetchFn, now).finally(() => {
    inflight = undefined;
  });
  if (cache === undefined) return inflight;
  return cache.flags;
}

/** Tests : oublie la dernière lecture. */
export function resetFlagsForTests(): void {
  cache = undefined;
  inflight = undefined;
}

/** Réponse publique de GET /flags : les flags, et de quoi brancher la mesure d'audience de l'app (clé publique). */
export function publicFlags(): FeatureFlags & { posthog: PosthogSettings | null } {
  return { ...currentFlags(), posthog: posthogSettings() ?? null };
}
