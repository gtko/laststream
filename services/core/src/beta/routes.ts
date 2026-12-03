import type { AppDeps } from '../deps.js';
import type { App } from '../http/app-env.js';
import { sendJson } from '../http/respond.js';
import { SECRET_KEY } from '../config/secret.js';
import { runtimeEnv } from '../platform/index.js';
import { isRecord } from '../sources/http.js';
import { MAX_BETA_KEY_STOCK } from '../user/app-settings.js';
import type { UserBackend, UserRepo } from '../user/repo.js';
import { nowIso } from '../user/session.js';
import { UserApiError } from '../user/validation.js';
import { betaSignals, checkMailDomain, checkNetwork } from './guard.js';
import { BETA_ACCESS_MONTHS, BETA_KEY_TTL_HOURS, normalizeEmail } from './keys.js';
import { betaKeyEmail } from './mail.js';

/**
 * Routes publiques des clés bêta (LAST-1712), appelées par la page laststream.app/beta/ :
 *   GET  /user/beta/keys  → { open, total, remaining, ttlHours, accessMonths, siteKey }
 *   POST /user/beta/keys  { email, lang?, token?, device?, fp? } → { sent: true, remaining }, ou { sent: false, waitlisted: true,
 *     remaining: 0 } quand le stock est vide : l'adresse entre en liste d'attente et sa clé part à la prochaine ouverture.
 * Une clé par personne (LAST-1745) : adresse ramenée à sa boîte réelle, domaines jetables et relais d'alias refusés, VPN,
 * Tor et hébergeurs refusés, une seule adresse par connexion, par appareil et par empreinte de navigateur (voir guard.ts).
 * La clé n'est jamais renvoyée dans la réponse : elle part par e-mail, ce qui prouve que l'adresse existe.
 */

const SITEVERIFY = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';

function env(name: string): string | undefined {
  const raw = runtimeEnv().get(name)?.trim();
  return raw ? raw : undefined;
}

/** Stock par défaut (LASTADDON_BETA_KEYS), utilisé tant que l'administration n'a rien réglé. Absent : 0, page fermée. */
export function defaultBetaKeyStock(): number {
  const n = Number(env('LASTADDON_BETA_KEYS'));
  return Number.isInteger(n) && n >= 0 && n <= MAX_BETA_KEY_STOCK ? n : 0;
}

/** Captcha Turnstile : actif seulement si le secret est posé. La clé de site est publique. */
function turnstile(): { siteKey: string; secret: string } | undefined {
  const siteKey = env('TURNSTILE_SITE_KEY');
  const secret = env('TURNSTILE_SECRET_KEY');
  return siteKey === undefined || secret === undefined ? undefined : { siteKey, secret };
}

async function verifyTurnstile(fetchImpl: typeof fetch, secret: string, token: unknown, ip: string | undefined): Promise<boolean> {
  if (typeof token !== 'string' || token === '' || token.length > 2048) return false;
  const form = new URLSearchParams({ secret, response: token });
  if (ip !== undefined) form.set('remoteip', ip);
  try {
    const res = await fetchImpl(SITEVERIFY, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: form.toString() });
    if (!res.ok) return false;
    const body: unknown = await res.json();
    return isRecord(body) && body.success === true;
  } catch {
    return false;
  }
}

/**
 * Garde-fous « une clé par personne » : actifs par défaut. LASTADDON_BETA_GUARDS=off les coupe (tests manuels de
 * l'administrateur, serveur auto-hébergé) ; restent alors la règle d'une clé par adresse, la limite de débit et le captcha.
 */
function guardsOn(): boolean {
  return env('LASTADDON_BETA_GUARDS') !== 'off';
}

let localSecret: string | undefined;
/** Clé des HMAC : le secret du serveur ; à défaut (développement), un secret tiré au démarrage. */
function guardSecret(): string {
  const secret = env(SECRET_KEY);
  if (secret !== undefined) return `beta-guard|${secret}`;
  localSecret ??= crypto.randomUUID();
  return localSecret;
}

/** E-mails envoyés au plus par passage (une réouverture de 100 clés se vide en quelques passages). */
const DRAIN_BATCH = 20;

const publicBase = (fallback: string): string => (env('LASTADDON_PUBLIC_URL') ?? fallback).replace(/\/+$/, '');

/**
 * Sert la liste d'attente : tant qu'il reste des clés, les adresses en attente reçoivent la leur par e-mail, dans l'ordre
 * d'arrivée. Appelé après un changement du stock dans l'administration et à chaque lecture du compteur. Ne lève jamais.
 */
export async function drainBetaWaitlist(deps: AppDeps, users: UserRepo, origin: string): Promise<void> {
  const mailer = deps.mailer;
  if (mailer === undefined) return;
  try {
    const total = (await users.betaKeyStockSetting()) ?? defaultBetaKeyStock();
    const base = publicBase(origin);
    for (const key of await users.takeBetaKeysToSend({ total, now: nowIso(), limit: DRAIN_BATCH })) {
      try {
        await mailer.send(betaKeyEmail(key.email, key.code, `${base}/?invite=${encodeURIComponent(key.code)}`, key.lang, key.expiresAt));
      } catch (err) {
        await users.unmarkBetaKeyEmailed(key.emailKey).catch(() => undefined);
        console.error('[beta] e-mail de la liste d’attente non envoyé', err instanceof Error ? err.name : 'inconnu');
        return;
      }
    }
  } catch (err) {
    console.error('[beta] liste d’attente non servie', err instanceof Error ? err.name : 'inconnu');
  }
}

/** Tâche à finir après la réponse : waitUntil sous Workers, promesse détachée sous Node. */
export function afterBetaResponse(c: { executionCtx: { waitUntil(p: Promise<unknown>): void } }, task: Promise<void>): void {
  const safe = task.catch(() => undefined);
  try {
    c.executionCtx.waitUntil(safe);
  } catch {
    void safe;
  }
}

export function registerBetaKeyRoutes(router: App, deps: AppDeps, backend: UserBackend): void {
  const db = (): UserRepo => backend.users();
  const total = async (users: UserRepo): Promise<number> => (await users.betaKeyStockSetting()) ?? defaultBetaKeyStock();

  router.get('/beta/keys', async (c) => {
    const users = db();
    const stock = await users.betaStock(await total(users), nowIso());
    // Sans service d'e-mail, aucune clé ne peut être remise : la page reste fermée.
    const open = stock.total > 0 && deps.mailer !== undefined;
    if (open && stock.pending) afterBetaResponse(c, drainBetaWaitlist(deps, users, new URL(c.req.url).origin));
    return sendJson(c, { open, total: stock.total, remaining: open ? stock.remaining : 0, ttlHours: BETA_KEY_TTL_HOURS, accessMonths: BETA_ACCESS_MONTHS, siteKey: turnstile()?.siteKey ?? null });
  });

  router.post('/beta/keys', async (c) => {
    const body = c.get('body');
    if (!isRecord(body)) throw new UserApiError(400, 'invalid_body');
    const users = db();
    const stockTotal = await total(users);
    if (stockTotal <= 0 || deps.mailer === undefined) throw new UserApiError(404, 'beta_closed');
    const email = normalizeEmail(body.email);
    if (email === undefined) throw new UserApiError(400, 'invalid_email');
    // Champ piège (invisible sur la page) : un robot qui le remplit reçoit la même réponse qu'une demande acceptée.
    if (typeof body.website === 'string' && body.website !== '') {
      return sendJson(c, { sent: true, remaining: (await users.betaStock(stockTotal, nowIso())).remaining });
    }
    const captcha = turnstile();
    if (captcha !== undefined && !(await verifyTurnstile(deps.fetch ?? fetch, captcha.secret, body.token, c.get('ip')))) {
      throw new UserApiError(403, 'captcha_failed');
    }
    const fetchImpl = deps.fetch ?? fetch;
    const guards = guardsOn();
    if (guards) {
      // Réseau qui masque la personne (VPN, Tor, relais privé, hébergeur) : une clé par personne ne se contrôle pas derrière.
      const network = await checkNetwork(fetchImpl, { ...c.get('net'), ip: c.get('ip') });
      if (network !== undefined) throw new UserApiError(403, network === 'tor' ? 'beta_tor' : 'beta_vpn');
      // Domaine sans boîte aux lettres, ou posé sur un service d'adresses jetables.
      const domain = await checkMailDomain(fetchImpl, email.email.slice(email.email.lastIndexOf('@') + 1));
      if (domain !== 'ok') throw new UserApiError(400, 'invalid_email');
    }
    const signals = guards ? await betaSignals(guardSecret(), { net: { ...c.get('net'), ip: c.get('ip') }, device: body.device, fp: body.fp }) : [];
    const lang = typeof body.lang === 'string' && /^[a-z]{2,3}(-[A-Za-z]{2,4})?$/.test(body.lang) ? body.lang : 'fr';
    const result = await users.requestBetaKey({ email, lang, total: stockTotal, now: nowIso(), signals });
    if (result.status === 'duplicate') throw new UserApiError(409, 'beta_already_claimed');
    if (result.status === 'sold_out') throw new UserApiError(410, 'beta_sold_out');
    if (result.status === 'waitlisted') return sendJson(c, { sent: false, waitlisted: true, remaining: 0 });
    if (result.status === 'used') throw new UserApiError(409, 'beta_key_used');
    if (result.status === 'send') {
      const base = publicBase(new URL(c.req.url).origin);
      try {
        await deps.mailer.send(betaKeyEmail(result.email, result.code, `${base}/?invite=${encodeURIComponent(result.code)}`, lang, result.expiresAt));
      } catch (err) {
        await users.unmarkBetaKeyEmailed(email.key).catch(() => undefined);
        console.error('[beta] e-mail de la clé non envoyé', err instanceof Error ? err.name : 'inconnu');
        throw new UserApiError(502, 'mail_unavailable');
      }
    }
    return sendJson(c, { sent: true, remaining: (await users.betaStock(stockTotal, nowIso())).remaining });
  });
}
