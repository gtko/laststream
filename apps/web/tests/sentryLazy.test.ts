// Sentry hors du démarrage : erreurs et messages des premières secondes gardés puis rejoués par le client chargé plus tard.
import { describe, expect, it, vi } from 'vitest';
import { armSentry } from '../src/observability/sentry';
import { reportMessage } from '../src/data/monitor';

describe('Sentry chargé après le démarrage', () => {
  it('client introuvable (hors ligne) : aucune erreur remontée, les messages restent gardés', async () => {
    let run: (() => void) | null = null;
    armSentry('dsn', () => Promise.reject(new Error('offline')), (cb) => { run = cb; });
    expect(() => run!()).not.toThrow();
    await new Promise((r) => setTimeout(r, 0));
    expect(() => reportMessage('gardé')).not.toThrow();
  });

  it('garde erreurs et messages d’avant le client, les rejoue, puis envoie en direct', async () => {
    let run: (() => void) | null = null;
    const live = vi.fn();
    const startSentry = vi.fn((_dsn: string, _env: string, _rel: string | undefined, _early: unknown[]) => live as never);
    armSentry('https://k@o1.ingest.sentry.io/1', async () => ({ startSentry }), (cb) => { run = cb; });
    expect(startSentry).not.toHaveBeenCalled(); // rien chargé tant que le navigateur n'a pas soufflé
    window.dispatchEvent(new ErrorEvent('error', { error: new Error('tôt'), message: 'tôt' }));
    reportMessage('update_blocked', { level: 'warning' });
    for (let i = 0; i < 40; i++) reportMessage('boucle');
    run!();
    await vi.waitFor(() => expect(startSentry).toHaveBeenCalledTimes(1));
    const early = startSentry.mock.calls[0]![3];
    expect(early).toHaveLength(1);
    expect((early[0] as Error).message).toBe('tôt');
    // Messages : celui du test précédent (hors ligne), puis update_blocked, plafond de 20 malgré la boucle.
    expect(live).toHaveBeenCalledTimes(20);
    expect(live.mock.calls[1]).toEqual(['update_blocked', { level: 'warning' }]);
    reportMessage('après');
    expect(live).toHaveBeenLastCalledWith('après', undefined);
  });

  it('un envoi qui lève ne casse pas l’appelant', async () => {
    let run: (() => void) | null = null;
    armSentry('dsn', async () => ({ startSentry: () => (() => { throw new Error('x'); }) as never }), (cb) => { run = cb; });
    run!();
    await new Promise((r) => setTimeout(r, 0));
    expect(() => reportMessage('m')).not.toThrow();
  });
});
