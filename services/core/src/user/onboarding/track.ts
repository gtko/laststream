import { createHmac } from 'node:crypto';
import { posthogSettings } from '../../flags/flags.js';

/**
 * Suivi du parcours d'accueil (onboarding) dans PostHog : inscription, connexion, profils, sources, premier film. Les
 * événements partent du serveur, au nom d'un identifiant pseudonyme du compte (HMAC de la clé serveur, jamais l'identifiant
 * ni le pseudo) : un même compte garde le même identifiant d'un jour à l'autre et d'un appareil à l'autre, ce qui permet
 * un entonnoir fiable (l'app, elle, n'envoie à PostHog que des pages vues sans identifiant stable). Aucun profil de personne
 * n'est créé ($process_person_profile false), aucune donnée personnelle ne part.
 *
 * Sans clé PostHog (serveur auto-hébergé, tests) : rien ne part.
 */

/** Événements que le serveur constate lui-même. */
const SERVER_EVENTS = ['compte_cree', 'connecte', 'profil_cree', 'membre_ajoute', 'membre_rejoint'] as const;
/** Événements que l'app signale (route POST /user/onboarding/event). */
export const APP_EVENTS = [
  'guide_affiche',
  'guide_ouvert',
  'etape_ouverte',
  'video_vue',
  'montre_moi',
  'etape_passee',
  'guide_ferme',
  'guide_termine',
  'source_ajoutee',
  'film_lance',
  'film_regarde',
  // Tableau des fonctions de l'app (#/fonctions) : badge obtenu, page ouverte, « Essayer » touché.
  'fonction_debloquee',
  'fonctions_ouvert',
  'fonction_essayee',
  // Widget « À découvrir » de l'accueil : affiché, puis une fonction proposée touchée.
  'fonctions_widget_vu',
  'fonction_widget_essayee',
] as const;
export type OnboardingEvent = (typeof SERVER_EVENTS)[number] | (typeof APP_EVENTS)[number];

/** Préfixe des événements dans PostHog (entonnoir « Onboarding »). */
const EVENT_PREFIX = 'onboarding_';
const TIMEOUT_MS = 2_500;

/** Identifiant pseudonyme et stable d'un compte pour PostHog (32 caractères hexadécimaux). */
export function onboardingDistinctId(accountId: string, secret: string): string {
  return 'acct_' + createHmac('sha256', secret).update('onboarding:' + accountId).digest('hex').slice(0, 32);
}

/** Propriétés acceptées avec un événement : courtes, sans texte libre. */
export type OnboardingProps = Readonly<Record<string, string | number | boolean>>;

/**
 * Envoie un événement du parcours d'accueil à PostHog. Ne lève jamais : la mesure ne doit gêner ni l'inscription ni l'app.
 * `fetchFn` : fetch injecté (deps.fetch), le fetch global par défaut.
 */
export async function captureOnboarding(
  input: { accountId: string; secret: string; event: OnboardingEvent; props?: OnboardingProps | undefined; now?: number },
  fetchFn: typeof fetch = fetch,
): Promise<boolean> {
  const settings = posthogSettings();
  if (settings === undefined) return false;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const res = await fetchFn(settings.host + '/i/v0/e/', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        api_key: settings.key,
        event: EVENT_PREFIX + input.event,
        distinct_id: onboardingDistinctId(input.accountId, input.secret),
        timestamp: new Date(input.now ?? Date.now()).toISOString(),
        properties: { ...input.props, $process_person_profile: false, $lib: 'laststream-server' },
      }),
      signal: controller.signal,
    });
    return res.ok;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}
