/* Mesure d'audience (PostHog, LAST-1711) : web, application Windows (WebView2) et Android.
 * Sans cookie ni stockage sur l'appareil (cookieless_mode « always » : PostHog compte les visiteurs avec une empreinte
 * calculée et renouvelée chaque jour côté serveur), IP anonymisées dans le projet, aucune personne identifiée, aucun
 * enregistrement de session, aucune capture automatique des clics ou des saisies. Ce qui part : les pages vues (route
 * seulement, jamais de code ni de paramètre d'adresse) et l'environnement (web, windows, android). Rien pour un profil enfant.
 *
 * La bibliothèque est chargée à la demande, une fois l'app affichée : elle ne pèse pas sur le démarrage. La clé (publique)
 * vient du serveur (GET /flags) : sans clé, rien n'est chargé. Jamais en développement ni dans les tests. */
import type { PostHog } from 'posthog-js';
import { isKidProfile } from '../data/auth';
import { flags, onFlags, type PosthogConfig } from '../data/flags';
import { resolveEnvironment } from './sentry';

let client: PostHog | null = null;
let starting = false;

/**
 * Adresse réduite à la route : `#/title/movie/123?x` → `<origine>/#/title`. Les segments suivants (identifiants, codes
 * d'invitation, jetons) et tout paramètre sont retirés. L'origine des coques (tauri, capacitor) est gardée telle quelle.
 */
export function routeUrl(href: string): string {
  try {
    const url = new URL(href);
    const route = /^#\/([a-z0-9-]+)/i.exec(url.hash)?.[1];
    return url.origin + '/' + (route ? '#/' + route.toLowerCase() : '');
  } catch {
    return '';
  }
}

/** Retire de l'événement toute adresse complète (page, référent) : seule la route reste. */
type Props = Record<string, unknown>;
export function scrubProperties(props: Props): Props {
  const out: Props = { ...props };
  for (const key of ['$current_url', '$referrer', '$initial_current_url', '$initial_referrer']) {
    if (typeof out[key] === 'string') out[key] = key.includes('referrer') ? '$direct' : routeUrl(out[key] as string);
  }
  for (const key of ['$pathname', '$initial_pathname']) if (key in out) out[key] = '/';
  delete out.$set;
  delete out.$set_once;
  return out;
}

function capturePage(): void {
  if (client === null || isKidProfile()) return;
  client.capture('$pageview', { $current_url: routeUrl(location.href) });
}

async function start(config: PosthogConfig): Promise<void> {
  if (client !== null || starting) return;
  starting = true;
  try {
    const { default: posthog } = await import('posthog-js');
    posthog.init(config.key, {
      api_host: config.host,
      cookieless_mode: 'always',
      persistence: 'memory',
      disable_persistence: true,
      person_profiles: 'never',
      autocapture: false,
      rageclick: false,
      capture_pageview: false,
      capture_pageleave: false,
      capture_dead_clicks: false,
      capture_heatmaps: false,
      capture_exceptions: false,
      capture_performance: false,
      disable_session_recording: true,
      disable_surveys: true,
      disable_product_tours: true,
      disable_conversations: true,
      disable_web_experiments: true,
      disable_external_dependency_loading: true,
      // Les flags sont évalués par le serveur Laststream (GET /flags) : pas d'appel /flags depuis l'appareil.
      advanced_disable_flags: true,
      save_referrer: false,
      mask_personal_data_properties: true,
      before_send: (event) => {
        if (event === null || isKidProfile()) return null;
        event.properties = scrubProperties(event.properties as Props) as typeof event.properties;
        return event;
      },
    });
    posthog.register({ environnement: resolveEnvironment(), version: typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : '' });
    client = posthog;
    capturePage();
    window.addEventListener('hashchange', capturePage);
  } catch {
    // La mesure d'audience ne doit jamais gêner l'app (bloqueur de publicité, réseau coupé).
  } finally {
    starting = false;
  }
}

/** Lance la mesure d'audience quand la clé est connue, après l'affichage (temps libre du navigateur). */
export function initAnalytics(): void {
  if (import.meta.env.DEV || import.meta.env.MODE === 'test') return;
  const later = (fn: () => void): void => {
    if (typeof requestIdleCallback === 'function') requestIdleCallback(fn, { timeout: 5_000 });
    else setTimeout(fn, 3_000);
  };
  const tryStart = (): void => {
    const config = flags().posthog;
    if (config !== null) later(() => void start(config));
  };
  tryStart();
  onFlags(() => tryStart());
}
