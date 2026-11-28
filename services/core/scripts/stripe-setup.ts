// Configuration du compte Stripe du service en ligne (LAST-1662) : produit, prix annuel, essai payant, coupon filleul,
// portail client et webhook, puis secrets du Worker. Idempotent : ce qui existe déjà (mêmes identifiants) est repris.
//
//   npm run stripe:setup -- --key-ref "op://Coffre/Élément/champ" --account acct_… [--dry-run] [--no-push]
//
// La clé secrète est lue dans 1Password (`op read`, comme seed-demo-keys) ou dans STRIPE_SECRET_KEY. Aucune valeur
// secrète n'est affichée : seuls des identifiants publics (prod_…, price_…, coupon, we_…) sortent. Les secrets du Worker
// sont envoyés à `wrangler secret put` par l'entrée standard. Voir docs/abonnement.md, « Mise en route ».
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createStripeClient, StripeError, type FormValue, type StripeClient } from '../src/billing/stripe.js';
import { defaultOpRunner, findOpBinary } from './seed-demo-keys.js';

export const PRODUCT_ID = 'laststream_online';
export const YEARLY_LOOKUP = 'laststream_yearly';
export const TRIAL_LOOKUP = 'laststream_trial_48h';
export const COUPON_ID = 'laststream_filleul';
export const WEBHOOK_URL = 'https://app.laststream.app/billing/stripe/webhook';
export const WEBHOOK_EVENTS = [
  'checkout.session.completed',
  'customer.subscription.created',
  'customer.subscription.updated',
  'customer.subscription.deleted',
  'customer.subscription.paused',
  'customer.subscription.resumed',
  'invoice.paid',
];
const WRANGLER = 'wrangler@4.151.1';

export interface SetupPlan {
  yearlyAmount: number;
  trialAmount: number;
  currency: string;
}
export const DEFAULT_PLAN: SetupPlan = { yearlyAmount: 2400, trialAmount: 50, currency: 'eur' };

export interface SetupResult {
  account: string;
  livemode: boolean;
  productId: string;
  yearlyPriceId: string;
  trialPriceId: string;
  couponId: string;
  portalConfigurationId: string;
  webhookId: string;
  /** Secret de signature du webhook : seulement quand le webhook vient d'être créé (Stripe ne le redonne jamais). */
  webhookSecret: string | undefined;
  /** Ce qui a été créé (le reste existait déjà). */
  created: string[];
}

interface List<T> {
  data: T[];
}
interface Price {
  id: string;
  unit_amount: number | null;
  currency: string;
  active: boolean;
  recurring: { interval: string } | null;
}

async function getOrNull<T>(stripe: StripeClient, path: string): Promise<T | null> {
  try {
    return await stripe.get<T>(path);
  } catch (err) {
    if (err instanceof StripeError && err.status === 404) return null;
    throw err;
  }
}

async function priceByLookup(stripe: StripeClient, lookup: string): Promise<Price | undefined> {
  const list = await stripe.get<List<Price>>(`/prices?active=true&lookup_keys[]=${encodeURIComponent(lookup)}`);
  return list.data[0];
}

/**
 * Crée ce qui manque sur le compte Stripe. `expectedAccount` protège contre une clé d'un autre compte : rien n'est créé
 * si l'identifiant du compte de la clé diffère. `dryRun` : lecture seule, `created` liste ce qui serait créé.
 */
export async function setupStripe(stripe: StripeClient, expectedAccount: string, opts: { dryRun: boolean; plan?: SetupPlan }): Promise<SetupResult> {
  const plan = opts.plan ?? DEFAULT_PLAN;
  const account = await stripe.get<{ id: string }>('/account');
  if (account.id !== expectedAccount) throw new Error(`clé d'un autre compte Stripe (${account.id}, attendu ${expectedAccount}) : rien n'est créé`);
  const balance = await stripe.get<{ livemode: boolean }>('/balance');
  const created: string[] = [];
  const make = async <T>(label: string, path: string, params: Record<string, FormValue>, fallback: T): Promise<T> => {
    created.push(label);
    if (opts.dryRun) return fallback;
    return stripe.post<T>(path, params, `laststream-setup-${label}`);
  };

  const product =
    (await getOrNull<{ id: string }>(stripe, `/products/${PRODUCT_ID}`)) ??
    (await make('produit', '/products', { id: PRODUCT_ID, name: 'Laststream en ligne', description: 'Abonnement de soutien au service en ligne Laststream (app.laststream.app).' }, { id: PRODUCT_ID }));

  const yearly =
    (await priceByLookup(stripe, YEARLY_LOOKUP)) ??
    (await make<Price>(
      'prix-annuel',
      '/prices',
      { product: product.id, currency: plan.currency, unit_amount: plan.yearlyAmount, recurring: { interval: 'year' }, lookup_key: YEARLY_LOOKUP, nickname: 'Soutenir, par an' },
      { id: '(price annuel)', unit_amount: plan.yearlyAmount, currency: plan.currency, active: true, recurring: { interval: 'year' } },
    ));
  if (yearly.unit_amount !== plan.yearlyAmount || yearly.recurring?.interval !== 'year') {
    throw new Error(`le prix ${YEARLY_LOOKUP} existe avec un autre montant ou rythme (${yearly.unit_amount} ${yearly.currency}) : corrige-le à la main`);
  }

  const trial =
    (await priceByLookup(stripe, TRIAL_LOOKUP)) ??
    (await make<Price>(
      'prix-essai',
      '/prices',
      { product: product.id, currency: plan.currency, unit_amount: plan.trialAmount, lookup_key: TRIAL_LOOKUP, nickname: 'Essai 48 h' },
      { id: '(price essai)', unit_amount: plan.trialAmount, currency: plan.currency, active: true, recurring: null },
    ));
  if (trial.unit_amount !== plan.trialAmount || trial.recurring !== null) {
    throw new Error(`le prix ${TRIAL_LOOKUP} existe avec un autre montant ou est récurrent : corrige-le à la main`);
  }

  // Moitié prix la première année du filleul. « repeating » 12 mois et non « once » : une facture d'essai consommerait
  // un coupon « once ».
  const coupon =
    (await getOrNull<{ id: string }>(stripe, `/coupons/${COUPON_ID}`)) ??
    (await make('coupon', '/coupons', { id: COUPON_ID, name: 'Billet de parrainage : 1re année à moitié prix', percent_off: 50, duration: 'repeating', duration_in_months: 12 }, { id: COUPON_ID }));

  const portals = await stripe.get<List<{ id: string; metadata?: Record<string, string> }>>('/billing_portal/configurations?limit=100');
  const portal =
    portals.data.find((p) => p.metadata?.app === 'laststream') ??
    (await make('portail', '/billing_portal/configurations', {
      business_profile: { headline: 'Laststream : ton abonnement de soutien' },
      default_return_url: 'https://app.laststream.app/?billing=portal',
      features: {
        invoice_history: { enabled: true },
        payment_method_update: { enabled: true },
        customer_update: { enabled: true, allowed_updates: ['email', 'address', 'name'] },
        subscription_cancel: { enabled: true, mode: 'at_period_end' },
      },
      metadata: { app: 'laststream' },
    }, { id: '(configuration du portail)' }));

  const hooks = await stripe.get<List<{ id: string; url: string; enabled_events: string[] }>>('/webhook_endpoints?limit=100');
  const existingHook = hooks.data.find((h) => h.url === WEBHOOK_URL);
  if (existingHook !== undefined) {
    const missing = WEBHOOK_EVENTS.filter((e) => !existingHook.enabled_events.includes(e) && !existingHook.enabled_events.includes('*'));
    if (missing.length > 0 && !opts.dryRun) await stripe.post(`/webhook_endpoints/${existingHook.id}`, { enabled_events: WEBHOOK_EVENTS });
    if (missing.length > 0) created.push('événements-webhook');
  }
  const hook =
    existingHook ??
    (await make<{ id: string; secret?: string }>('webhook', '/webhook_endpoints', {
      url: WEBHOOK_URL,
      enabled_events: WEBHOOK_EVENTS,
      description: 'Laststream : abonnement de soutien',
      api_version: '2024-06-20',
    }, { id: '(webhook)' }));

  return {
    account: account.id,
    livemode: balance.livemode,
    productId: product.id,
    yearlyPriceId: yearly.id,
    trialPriceId: trial.id,
    couponId: coupon.id,
    portalConfigurationId: portal.id,
    webhookId: hook.id,
    webhookSecret: existingHook === undefined && 'secret' in hook ? hook.secret : undefined,
    created,
  };
}

/** Secrets et variables du Worker, dans l'ordre d'envoi. La clé secrète et le secret du webhook ne sont jamais affichés. */
export function workerSecrets(result: SetupResult, secretKey: string): [string, string][] {
  const out: [string, string][] = [
    ['STRIPE_SECRET_KEY', secretKey],
    ['STRIPE_PRICE_ID', result.yearlyPriceId],
    ['STRIPE_TRIAL_PRICE_ID', result.trialPriceId],
    ['STRIPE_REFERRAL_COUPON_ID', result.couponId],
    ['STRIPE_PORTAL_CONFIGURATION_ID', result.portalConfigurationId],
  ];
  if (result.webhookSecret !== undefined) out.push(['STRIPE_WEBHOOK_SECRET', result.webhookSecret]);
  return out;
}

function putSecret(name: string, value: string, cwd: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const args = ['--yes', WRANGLER, 'secret', 'put', name];
    const child = spawn('npx', args, { cwd, stdio: ['pipe', 'ignore', 'inherit'], shell: process.platform === 'win32' });
    child.on('error', reject);
    child.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`wrangler secret put ${name} : code ${code}`))));
    child.stdin.end(value);
  });
}

async function readSecretKey(keyRef: string | undefined): Promise<string> {
  if (keyRef === undefined) {
    const env = process.env.STRIPE_SECRET_KEY?.trim();
    if (env) return env;
    throw new Error('clé introuvable : passe --key-ref "op://…" (1Password) ou définis STRIPE_SECRET_KEY');
  }
  const value = (await defaultOpRunner(findOpBinary())(keyRef)).trim();
  if (!/^(sk|rk)_(live|test)_[A-Za-z0-9]+$/.test(value)) throw new Error('la référence 1Password ne contient pas une clé secrète Stripe (sk_… ou rk_…)');
  return value;
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const option = (name: string) => {
    const at = args.indexOf(name);
    return at === -1 ? undefined : args[at + 1];
  };
  const account = option('--account');
  if (account === undefined || !account.startsWith('acct_')) throw new Error('précise le compte attendu : --account acct_…');
  const dryRun = args.includes('--dry-run');
  const push = !dryRun && !args.includes('--no-push');
  const secretKey = await readSecretKey(option('--key-ref'));
  const stripe = createStripeClient(secretKey);
  const result = await setupStripe(stripe, account, { dryRun });
  console.log(`Compte ${result.account} (${result.livemode ? 'mode RÉEL' : 'mode test'})${dryRun ? ' : simulation, rien n’est créé' : ''}`);
  console.log(`  produit ${result.productId} · prix annuel ${result.yearlyPriceId} · essai ${result.trialPriceId}`);
  console.log(`  coupon ${result.couponId} · portail ${result.portalConfigurationId} · webhook ${result.webhookId}`);
  console.log(result.created.length > 0 ? `  ${dryRun ? 'à créer' : 'créé'} : ${result.created.join(', ')}` : '  tout existait déjà');
  if (!dryRun && result.webhookSecret === undefined) {
    console.log('  webhook déjà présent : son secret n’est pas redonné par Stripe. Si STRIPE_WEBHOOK_SECRET manque au Worker,');
    console.log('  copie-le depuis le tableau de bord Stripe (Développeurs > Webhooks) avec `npx wrangler secret put STRIPE_WEBHOOK_SECRET`.');
  }
  if (!push) return;
  const cwd = fileURLToPath(new URL('..', import.meta.url));
  for (const [name, value] of workerSecrets(result, secretKey)) {
    await putSecret(name, value, cwd);
    console.log(`  secret du Worker : ${name} ✓`);
  }
  console.log('Fait. Le paiement est actif au prochain appel du Worker (pas besoin de redéployer).');
}

if (process.argv[1] !== undefined && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((err: unknown) => {
    // Jamais la valeur d'une clé : StripeError ne porte qu'un code, et les erreurs d'op ne sont pas reprises.
    const message = err instanceof StripeError ? `Stripe a refusé (${err.status} ${err.code})` : err instanceof Error ? err.message : 'erreur inconnue';
    console.error(`Configuration Stripe interrompue : ${message}`);
    process.exit(1);
  });
}
