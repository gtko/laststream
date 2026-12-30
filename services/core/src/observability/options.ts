import type { CloudflareOptions } from '@sentry/cloudflare';
import { beforeBreadcrumbFilter, beforeSendFilter, beforeSendTransactionFilter } from './scrub.js';

const WORKER_PLATFORM = 'cloudflare-workers';

export function workerSentryOptions(dsn: string | undefined, release: string): CloudflareOptions {
  return {
    dsn,
    environment: 'production',
    release,
    initialScope: { tags: { platform: WORKER_PLATFORM } },
    tracesSampleRate: 0.05,
    dataCollection: {
      userInfo: false,
      cookies: false,
      httpHeaders: false,
      httpBodies: [],
      urlQueryParams: false,
      stackFrameVariables: false,
    },
    tracePropagationTargets: [],
    beforeSend: beforeSendFilter,
    beforeSendTransaction: beforeSendTransactionFilter,
    beforeBreadcrumb: beforeBreadcrumbFilter,
  };
}
