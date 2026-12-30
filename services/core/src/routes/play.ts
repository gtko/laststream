import type { ContentfulStatusCode } from 'hono/utils/http-status';
import type { App, Ctx } from '../http/app-env.js';
import { originalUrl, sendBody, sendEmpty, sendJson } from '../http/respond.js';
import { ConfigDecodeError, decodeConfig } from '../config/codec.js';
import { type Config, ConfigValidationError } from '../config/schema.js';
import type { AppDeps } from '../deps.js';
import { platform } from '../platform/index.js';
import { type FailoverReason, type ResolveErrorCode, type ResolvedLink, resolveWithFailover } from '../play/failover.js';
import { type PlayFailureReason, renderFailure } from '../play/errors.js';
import { hostFromUrl } from '../play/hosts.js';
import { issuedUrls } from '../play/issued.js';
import { type PlayCopy, decodeCopiesToken } from '../play/token.js';

const RENDERED_REASON: Readonly<Record<FailoverReason, PlayFailureReason>> = {
  not_cached: 'not_cached',
  dead_link: 'dead_link',
  host_unavailable: 'host_unavailable',
  file_not_found: 'file_not_found',
  subscription_expired: 'subscription_expired',
  invalid_key: 'invalid_key',
  quota: 'quota',
  not_ready: 'not_cached',
  unsupported: 'unsupported_format',
  no_copy: 'no_copy',
  unknown: 'unknown',
  timeout: 'timeout',
  aborted: 'unknown',
};

function copyError(code: ResolveErrorCode): Error & { code: ResolveErrorCode } {
  return Object.assign(new Error(code), { code });
}

function readConfig(deps: AppDeps, encoded: string): Config | undefined {
  try {
    return decodeConfig(encoded, deps.secret, { allowPlain: deps.allowPlain });
  } catch (err) {
    if (err instanceof ConfigDecodeError || err instanceof ConfigValidationError) return undefined;
    throw err;
  }
}

function sendFailure(c: Ctx, reason: PlayFailureReason, accept: string | undefined): Response {
  const failure = renderFailure(reason, { accept });
  return sendBody(c, failure.body, failure.status as ContentfulStatusCode, failure.contentType);
}

export function registerPlayRoutes(app: App, deps: AppDeps): void {
  app.get('/:config/play/c/:token', async (c) => {
    c.header('Cache-Control', 'no-store');
    const accept = c.req.header('accept');

    const decoded = decodeCopiesToken(c.req.param('token'), deps.secret);
    if (decoded === null) {
      return sendJson(c, { error: 'invalid_token', message: 'Lien de lecture invalide.' }, 400);
    }

    const config = readConfig(deps, c.req.param('config'));
    if (config === undefined) {
      return sendJson(c, { error: 'invalid_config' }, 400);
    }

    if (decoded.releasedAt !== undefined && Date.parse(decoded.releasedAt) > Date.now()) {
      return sendFailure(c, 'not_released', accept);
    }
    const ageLimit = config.filters.ageLimit;
    if (typeof ageLimit === 'number' && decoded.ageFr !== undefined && decoded.ageFr > ageLimit) {
      return sendFailure(c, 'age_limit', accept);
    }

    const copies = decoded.copies.filter((copy) => copy.url !== undefined && copy.kind !== 'hoster');

    const resolveCopy = async (copy: PlayCopy): Promise<ResolvedLink> => {
      if (copy.url === undefined || hostFromUrl(copy.url) === undefined) throw copyError('unknown');
      return { url: copy.url, filename: copy.filename, size: copy.size };
    };

    const result = await resolveWithFailover({
      copies,
      resolve: resolveCopy,
      budgetMs: config.play.budgetMs,
    });

    if (!result.ok) {
      return sendFailure(c, RENDERED_REASON[result.reason], accept);
    }
    const location = hostFromUrl(result.link.url) === undefined ? undefined : new URL(result.link.url).href;
    if (location === undefined) {
      return sendFailure(c, 'unknown', accept);
    }
    platform().scheduler.background(issuedUrls().noteResolved(originalUrl(c), location));
    c.header('Location', location);
    return sendEmpty(c, 302);
  });
}
