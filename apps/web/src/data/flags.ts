/* Interrupteurs de fonctions (feature flags PostHog, LAST-1711), lus sur GET /flags du serveur Laststream : le serveur les
 * évalue chez PostHog (une fois par minute) et les applique lui-même (inscription, accès) ; l'app s'en sert pour l'affichage.
 * Aucune bibliothèque au démarrage : un fetch, et la dernière réponse gardée sur l'appareil pour un affichage immédiat.
 *
 * - `beta` : phase bêta. Pas de tarifs, pas d'abonnement à prendre (l'inscription reste sur invitation).
 * - `tarifs` : prix visibles. Sans effet tant que `beta` est actif.
 * - `inscriptionLibre` (flag « inscription-libre ») : création de compte sans billet ni clé d'invitation.
 * - `chaines` (flag « youtube-twitch ») : chaînes YouTube et Twitch suivies (source, accueil, lecteurs officiels, mode TV).
 * Un serveur sans flags (auto-hébergé, ancienne version) répond 404 : tout reste coupé, l'app se comporte comme avant. */
import { getBase } from './config';

export interface PosthogConfig {
  key: string;
  host: string;
}

export interface Flags {
  beta: boolean;
  tarifs: boolean;
  inscriptionLibre: boolean;
  chaines: boolean;
  posthog: PosthogConfig | null;
}

const STORAGE_KEY = 'laststream.flags';
const OFF: Flags = { beta: false, tarifs: false, inscriptionLibre: false, chaines: false, posthog: null };
const TIMEOUT_MS = 5_000;
/** Relecture quand l'app revient au premier plan, au plus une fois par minute (le serveur garde ses flags une minute). */
const REFRESH_MS = 60_000;

function sanitize(raw: unknown): Flags {
  if (raw === null || typeof raw !== 'object') return { ...OFF };
  const r = raw as Record<string, unknown>;
  const ph = r.posthog as Record<string, unknown> | null | undefined;
  const posthog =
    ph && typeof ph.key === 'string' && /^phc_[A-Za-z0-9]{20,64}$/.test(ph.key) && typeof ph.host === 'string' && /^https:\/\/[a-z0-9.-]+$/i.test(ph.host)
      ? { key: ph.key, host: ph.host }
      : null;
  return { beta: r.beta === true, tarifs: r.tarifs === true, inscriptionLibre: r.inscriptionLibre === true, chaines: r.chaines === true, posthog };
}

function readStored(): Flags {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? sanitize(JSON.parse(raw)) : { ...OFF };
  } catch {
    return { ...OFF };
  }
}

let current: Flags = readStored();
let loadedAt = 0;
let inflight: Promise<Flags> | null = null;
const listeners = new Set<(flags: Flags) => void>();

/** Flags en vigueur (dernière réponse du serveur, ou celle gardée sur l'appareil). */
export const flags = (): Flags => current;
/** Phase bêta : ni tarifs ni abonnement à prendre. */
export const isBeta = (): boolean => current.beta;
/** Inscription sans billet ni clé d'invitation. */
export const isOpenSignup = (): boolean => current.inscriptionLibre;
/** Chaînes YouTube et Twitch (flag « youtube-twitch »). */
export const channelsOn = (): boolean => current.chaines;
/** Prix et paiement visibles (jamais pendant la bêta). */
export const showPrices = (): boolean => current.tarifs && !current.beta;

/** Abonnement aux changements de flags ; renvoie la fonction de désabonnement. */
export function onFlags(fn: (flags: Flags) => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

function apply(next: Flags): void {
  const changed = JSON.stringify(next) !== JSON.stringify(current);
  current = next;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    /* stockage indisponible : valeur gardée en mémoire */
  }
  if (!changed) return;
  for (const fn of listeners) {
    try {
      fn(next);
    } catch {
      /* un écouteur fautif n'empêche pas les autres */
    }
  }
}

/** Relit les flags auprès du serveur. Serveur injoignable : la valeur en vigueur reste. 404 (pas de flags) : tout coupé. */
export function loadFlags(fetchFn: typeof fetch = fetch): Promise<Flags> {
  const base = getBase();
  if (!base) return Promise.resolve(current);
  inflight ??= (async () => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
    try {
      const res = await fetchFn(base + '/flags', { signal: controller.signal, credentials: 'omit' });
      if (res.status === 404) apply({ ...OFF });
      else if (res.ok) apply(sanitize(await res.json()));
      loadedAt = Date.now();
    } catch {
      /* hors ligne : on garde la dernière valeur connue */
    } finally {
      clearTimeout(timer);
      inflight = null;
    }
    return current;
  })();
  return inflight;
}

/** Lecture au démarrage, puis à chaque retour au premier plan (une fois par minute au plus). */
export function initFlags(): void {
  void loadFlags();
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && Date.now() - loadedAt > REFRESH_MS) void loadFlags();
  });
}

/** Tests : remet l'état de départ. */
export function resetFlagsForTests(next: Partial<Flags> = {}): void {
  current = { ...OFF, ...next };
  loadedAt = 0;
  inflight = null;
  listeners.clear();
}
