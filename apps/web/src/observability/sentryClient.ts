/* Client Sentry (chargé à part, après le démarrage : voir ./sentry.ts). Options : pas de traces de performance, pas de
 * Session Replay, pas de données personnelles. Chaque événement et fil d'Ariane passe par le filtre de confidentialité de
 * ./scrub. Compte : identifiant seulement, jamais pseudo ni e-mail. */
import { breadcrumbsIntegration, captureException, captureFeedback, captureMessage, init, type BrowserOptions } from '@sentry/browser';
import { auth, isKidProfile } from '../data/auth';
import { setFeedbackSentry } from '../data/feedback';
import type { SentryEnvironment } from './sentry';
import { scrubBreadcrumb, scrubEvent } from './scrub';

/** Options du client. Le profil et le compte sont lus à l'envoi, donc toujours à jour. */
export function buildSentryOptions(dsn: string, environment: SentryEnvironment, release?: string): BrowserOptions {
  return {
    dsn,
    environment,
    release,
    tracesSampleRate: 0,
    // Aucune donnée personnelle (IP, cookies, en-têtes, paramètres d'URL, variables locales) : c'est le rôle de
    // sendDefaultPii: false, remplacé par dataCollection dans Sentry 11.
    dataCollection: {
      userInfo: false,
      cookies: false,
      httpHeaders: false,
      httpBodies: [],
      urlQueryParams: false,
      stackFrameVariables: false,
    },
    maxBreadcrumbs: 50,
    // Fils d'Ariane : navigation, fetch et xhr seulement. Clics et saisies (dom) et console (intégration « Console »,
    // distincte de Breadcrumbs dans Sentry 11) ne sont jamais enregistrés.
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

/** Démarre le client et rejoue les erreurs survenues avant son chargement. Ne lève jamais. */
export function startSentry(dsn: string, environment: SentryEnvironment, release: string | undefined, earlyErrors: unknown[]): typeof captureMessage | null {
  try {
    init(buildSentryOptions(dsn, environment, release));
    setFeedbackSentry({ captureException, captureFeedback });
    for (const e of earlyErrors) captureException(e);
    return captureMessage;
  } catch {
    // La supervision ne doit jamais empêcher l'application de démarrer.
    return null;
  }
}
