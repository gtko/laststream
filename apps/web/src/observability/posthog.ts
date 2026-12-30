import type { PostHog } from 'posthog-js';
import { isKidProfile } from '../data/auth';
import { flags, onFlags, type PosthogConfig } from '../data/flags';
import { resolveEnvironment } from './sentry';

let client: PostHog | null = null;
let starting = false;

export function routeUrl(href: string): string {
  try {
    const url = new URL(href);
    const route = /^#\/([a-z0-9-]+)/i.exec(url.hash)?.[1];
    return url.origin + '/' + (route ? '#/' + route.toLowerCase() : '');
  } catch {
    return '';
  }
}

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
  } finally {
    starting = false;
  }
}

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
