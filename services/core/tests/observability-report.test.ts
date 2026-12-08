import { afterEach, describe, expect, it, vi } from 'vitest';
import { newApp } from '../src/http/app-env.js';
import { errorHandler } from '../src/http/common.js';
import { LtError } from '../src/lt/context.js';
import { ltErrorHandler } from '../src/lt/routes.js';
import { reportUnhandledError, setUnhandledErrorReporter } from '../src/observability/report.js';

afterEach(() => {
  setUnhandledErrorReporter(undefined);
  vi.restoreAllMocks();
});

describe('reportUnhandledError : récepteur des erreurs 500', () => {
  it('ne fait rien sans récepteur', () => {
    expect(() => reportUnhandledError(new Error('boom'))).not.toThrow();
  });

  it('transmet l\'erreur au récepteur installé, et ne propage jamais une panne du récepteur', () => {
    const error = new Error('boom');
    const reporter = vi.fn();
    setUnhandledErrorReporter(reporter);
    reportUnhandledError(error);
    expect(reporter).toHaveBeenCalledWith(error);

    setUnhandledErrorReporter(() => {
      throw new Error('récepteur en panne');
    });
    expect(() => reportUnhandledError(error)).not.toThrow();
  });
});

describe('errorHandler : remontée seulement pour les 500', () => {
  it('remonte une erreur interne et répond 500 sans contenu', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const reporter = vi.fn();
    setUnhandledErrorReporter(reporter);
    const app = newApp();
    app.onError(errorHandler);
    const internal = new TypeError('valeur interne');
    app.get('/boom', () => {
      throw internal;
    });

    const res = await app.request('/boom');

    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: 'internal_error' });
    expect(reporter).toHaveBeenCalledTimes(1);
    expect(reporter).toHaveBeenCalledWith(internal);
  });

  it('ne remonte pas les erreurs 4xx du parseur ou de l\'application', async () => {
    const reporter = vi.fn();
    setUnhandledErrorReporter(reporter);
    const app = newApp();
    app.onError(errorHandler);
    app.get('/refus', () => {
      throw Object.assign(new Error('payload trop grand'), { status: 413 });
    });

    const res = await app.request('/refus');

    expect(res.status).toBe(413);
    expect(await res.json()).toEqual({ error: 'bad_request' });
    expect(reporter).not.toHaveBeenCalled();
  });
});

describe('ltErrorHandler : remontée Sentry et métriques sur les 500 internes', () => {
  it('remonte une erreur interne non-LtError, pose failure et répond 500 { error: "internal" }', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const reporter = vi.fn();
    setUnhandledErrorReporter(reporter);
    const app = newApp();
    let recordedFailure: string | undefined;
    app.use('*', async (c, next) => {
      await next();
      recordedFailure = c.get('failure');
    });
    app.onError(ltErrorHandler);
    const internal = new TypeError('panne lt');
    app.get('/boom', () => {
      throw internal;
    });

    const res = await app.request('/boom');

    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: 'internal' });
    expect(reporter).toHaveBeenCalledTimes(1);
    expect(reporter).toHaveBeenCalledWith(internal);
    expect(recordedFailure).toBe('TypeError: panne lt');
  });

  it('ne remonte pas une LtError 4xx attendue', async () => {
    const reporter = vi.fn();
    setUnhandledErrorReporter(reporter);
    const app = newApp();
    app.onError(ltErrorHandler);
    app.get('/refus', () => {
      throw new LtError(400, 'invalid_query');
    });

    const res = await app.request('/refus');

    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: 'invalid_query' });
    expect(reporter).not.toHaveBeenCalled();
  });
});
