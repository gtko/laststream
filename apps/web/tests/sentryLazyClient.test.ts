// Client Sentry chargé après le démarrage : démarrage, rejeu des erreurs d'avant, échec silencieux ; moment du chargement.
import { afterEach, describe, expect, it, vi } from 'vitest';

const sdk = vi.hoisted(() => ({ init: vi.fn(), captureException: vi.fn(), captureMessage: vi.fn(), captureFeedback: vi.fn() }));
vi.mock('@sentry/browser', async (orig) => ({ ...(await orig<typeof import('@sentry/browser')>()), ...sdk }));

const { startSentry } = await import('../src/observability/sentryClient');
const { initSentry, whenIdle } = await import('../src/observability/sentry');

afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); delete (globalThis as { requestIdleCallback?: unknown }).requestIdleCallback; });

describe('startSentry', () => {
  it('démarre le client puis rejoue les erreurs d’avant son arrivée', () => {
    const e1 = new Error('a');
    const send = startSentry('https://k@o1.ingest.sentry.io/1', 'web', 'laststream-app@1', [e1, 'b']);
    expect(sdk.init).toHaveBeenCalledTimes(1);
    expect(sdk.captureException.mock.calls.map((c) => c[0])).toEqual([e1, 'b']);
    expect(send).toBe(sdk.captureMessage);
  });

  it('un échec du client ne casse jamais le démarrage', () => {
    sdk.init.mockImplementationOnce(() => { throw new Error('dsn'); });
    expect(startSentry('x', 'web', undefined, [])).toBeNull();
  });
});

describe('initSentry', () => {
  it('build avec DSN : erreurs gardées puis client chargé quand le navigateur souffle', async () => {
    let run: (() => void) | null = null;
    (globalThis as { requestIdleCallback?: unknown }).requestIdleCallback = (cb: () => void) => { run = cb; return 1; };
    sdk.init.mockClear();
    initSentry({ VITE_SENTRY_DSN: 'https://k@o1.ingest.sentry.io/1', DEV: false, MODE: 'production' });
    expect(sdk.init).not.toHaveBeenCalled();
    run!();
    await vi.waitFor(() => expect(sdk.init).toHaveBeenCalledTimes(1));
  });

  it('développement ou sans DSN : rien ne démarre', () => {
    sdk.init.mockClear();
    initSentry({ VITE_SENTRY_DSN: 'x', DEV: true });
    initSentry({ MODE: 'production' });
    expect(sdk.init).not.toHaveBeenCalled();
  });
});

describe('whenIdle', () => {
  it('sans requestIdleCallback (WebView) : 1,5 s plus tard', () => {
    vi.useFakeTimers();
    const run = vi.fn();
    whenIdle(run);
    vi.advanceTimersByTime(1400);
    expect(run).not.toHaveBeenCalled();
    vi.advanceTimersByTime(200);
    expect(run).toHaveBeenCalledTimes(1);
  });
});
