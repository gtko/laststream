import { breadcrumbsIntegration, captureException, captureFeedback, captureMessage, init, type BrowserOptions } from '@sentry/browser';
import { auth, isKidProfile } from '../data/auth';
import { setFeedbackSentry } from '../data/feedback';
import type { SentryEnvironment } from './sentry';
import { scrubBreadcrumb, scrubEvent } from './scrub';

export function buildSentryOptions(dsn: string, environment: SentryEnvironment, release?: string): BrowserOptions {
  return {
    dsn,
    environment,
    release,
    tracesSampleRate: 0,
    dataCollection: {
      userInfo: false,
      cookies: false,
      httpHeaders: false,
      httpBodies: [],
      urlQueryParams: false,
      stackFrameVariables: false,
    },
    maxBreadcrumbs: 50,
    integrations: (defaults) => [
      ...defaults.filter((integration) => integration.name !== 'Breadcrumbs' && integration.name !== 'Console'),
      breadcrumbsIntegration({ dom: false }),
    ],
    beforeSend(event) {
      event.tags = { ...event.tags, profileKind: isKidProfile() ? 'enfant' : 'principal' };
      if (auth.accountId) event.user = { id: auth.accountId };
      return scrubEvent(event, location.origin);
    },
    beforeBreadcrumb(crumb) {
      return scrubBreadcrumb(crumb, location.origin);
    },
  };
}

export function startSentry(dsn: string, environment: SentryEnvironment, release: string | undefined, earlyErrors: unknown[]): typeof captureMessage | null {
  try {
    init(buildSentryOptions(dsn, environment, release));
    setFeedbackSentry({ captureException, captureFeedback });
    for (const e of earlyErrors) captureException(e);
    return captureMessage;
  } catch {
    return null;
  }
}
