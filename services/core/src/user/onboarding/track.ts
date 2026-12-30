import { createHmac } from 'node:crypto';
import { posthogSettings } from '../../flags/flags.js';

const SERVER_EVENTS = ['compte_cree', 'connecte', 'profil_cree', 'membre_ajoute', 'membre_rejoint'] as const;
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
  'fonction_debloquee',
  'fonctions_ouvert',
  'fonction_essayee',
  'fonctions_widget_vu',
  'fonction_widget_essayee',
] as const;
export type OnboardingEvent = (typeof SERVER_EVENTS)[number] | (typeof APP_EVENTS)[number];

const EVENT_PREFIX = 'onboarding_';
const TIMEOUT_MS = 2_500;

export function onboardingDistinctId(accountId: string, secret: string): string {
  return 'acct_' + createHmac('sha256', secret).update('onboarding:' + accountId).digest('hex').slice(0, 32);
}

export type OnboardingProps = Readonly<Record<string, string | number | boolean>>;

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
