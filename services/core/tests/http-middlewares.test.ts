// Middlewares HTTP (adaptateurs *middleware.ts) montés par app.ts, testés seuls sur une application minimale.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createMaintenanceGate } from '../src/admin/maintenance.js';
import { newApp } from '../src/http/app-env.js';
import { edgeTrust, isEdgeRequest } from '../src/config/edge-middleware.js';
import { maintenanceMiddleware } from '../src/admin/maintenance-middleware.js';
import { metricsMiddleware } from '../src/metrics/middleware.js';
import { type MetricsService, noopSink } from '../src/metrics/core.js';

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('edgeTrust', () => {
  const SECRET = 'secret-du-relais-de-test';
  const app = () => {
    const a = newApp();
    a.use(async (c, next) => {
      c.set('ip', '10.0.0.1');
      c.set('net', { asn: undefined, asOrg: undefined, country: undefined });
      await next();
    });
    a.use(edgeTrust());
    a.get('/who', (c) => c.json({ edge: isEdgeRequest(c), ip: c.get('ip'), net: c.get('net') }));
    return a;
  };
  const headers = (secret: string) => ({
    'x-laststream-edge': secret,
    'x-laststream-client-ip': '203.0.113.9',
    'x-laststream-client-asn': '3215',
    'x-laststream-client-asorg': encodeURIComponent('Orange S.A.'),
    'x-laststream-client-country': 'fr',
  });

  it('secret valide : IP, opérateur et pays du client réel', async () => {
    vi.stubEnv('LASTADDON_EDGE_SECRET', SECRET);
    const body = await (await app().request('/who', { headers: headers(SECRET) })).json();
    expect(body).toEqual({ edge: true, ip: '203.0.113.9', net: { asn: 3215, asOrg: 'Orange S.A.', country: 'FR' } });
  });

  it('secret faux, trop court ou absent : en-têtes du relais ignorés', async () => {
    vi.stubEnv('LASTADDON_EDGE_SECRET', SECRET);
    expect(await (await app().request('/who', { headers: headers('mauvais-secret-de-test') })).json()).toMatchObject({ edge: false, ip: '10.0.0.1' });
    vi.stubEnv('LASTADDON_EDGE_SECRET', 'court');
    expect(await (await app().request('/who', { headers: headers('court') })).json()).toMatchObject({ edge: false, ip: '10.0.0.1' });
  });
});

describe('maintenance', () => {
  it('le cache de l’état est relu après 5 s ; une lecture en échec garde le service ouvert', async () => {
    let t = 0;
    let reads = 0;
    let fail = false;
    const gate = createMaintenanceGate(async () => {
      reads++;
      if (fail) throw new Error('lecture impossible');
      return { enabled: true, message: 'Mise à jour' };
    }, () => t);
    expect(await gate.current()).toEqual({ enabled: true, message: 'Mise à jour' });
    t = 4_999;
    await gate.current();
    expect(reads).toBe(1);
    t = 5_000;
    fail = true;
    expect(await gate.current()).toEqual({ enabled: true, message: 'Mise à jour' });
    gate.set({ enabled: false, message: '' });
    expect(await gate.current()).toEqual({ enabled: false, message: '' });
  });

  it('503 en JSON ou en page HTML, sauf administration, santé et connexion', async () => {
    const gate = createMaintenanceGate(async () => ({ enabled: true, message: '<b>Pause</b>' }));
    const app = newApp();
    app.use(maintenanceMiddleware(gate));
    app.all('*', (c) => c.text('ok'));
    const json = await app.request('/catalog');
    expect(json.status).toBe(503);
    expect(json.headers.get('retry-after')).toBe('300');
    expect(await json.json()).toEqual({ error: 'maintenance', message: '<b>Pause</b>' });
    const html = await app.request('/', { headers: { accept: 'text/html' } });
    expect(html.status).toBe(503);
    expect(await html.text()).toContain('&lt;b&gt;Pause&lt;/b&gt;');
    for (const [method, path] of [['GET', '/admin/x'], ['GET', '/health'], ['POST', '/user/login'], ['POST', '/billing/stripe/webhook'], ['GET', '/user/signup-info']]) {
      expect((await app.request(path, { method })).status, `${method} ${path}`).toBe(200);
    }
  });
});

describe('metricsMiddleware', () => {
  it('compte chaque requête et note les 5xx, sans jamais changer la réponse', async () => {
    const requests: [string, number][] = [];
    const errors: [string, number, string][] = [];
    let flushes = 0;
    const service: MetricsService = {
      sink: { ...noopSink, request: (group, status) => void requests.push([group, status]), error: (route, status, message) => void errors.push([route, status, message]) },
      report: () => Promise.reject(new Error('inutile ici')),
      flushIfDue: () => void flushes++,
    };
    const app = newApp();
    app.use(metricsMiddleware(() => service));
    app.get('/health', (c) => c.text('ok'));
    app.get('/boom', (c) => {
      c.set('failure', 'panne simulée');
      return c.text('ko', 500);
    });
    expect((await app.request('/health')).status).toBe(200);
    expect((await app.request('/boom')).status).toBe(500);
    expect(requests.map(([, status]) => status)).toEqual([200, 500]);
    expect(errors).toEqual([[expect.any(String), 500, 'panne simulée']]);
    expect(flushes).toBe(2);

    const broken = newApp();
    broken.use(metricsMiddleware(() => {
      throw new Error('mesures indisponibles');
    }));
    broken.get('/health', (c) => c.text('ok'));
    expect((await broken.request('/health')).status).toBe(200);
  });
});
