/* eslint-disable @typescript-eslint/no-explicit-any -- messages JSON dynamiques du protocole de la télécommande */
import { exports as workerExports } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';

/**
 * Télécommande (LAST-1690) contre le vrai Worker : appairage par un compte, échange de la clé du QR code par un téléphone sans
 * compte, relais des commandes et de l'état par le Durable Object RemoteRoom.
 */

const worker = (workerExports as unknown as { default: { fetch(input: string, init?: RequestInit): Promise<Response> } }).default;
const ADMIN = 'admin-test-secret-with-more-than-32-chars';
const PASSWORD = 'mot-de-passe-test-1';

let counter = 0;
const nextIp = (): string => `10.77.${Math.floor(counter / 250) % 250}.${(counter += 1) % 250}`;

async function api(method: string, path: string, options: { token?: string; body?: unknown; headers?: Record<string, string> } = {}): Promise<{ status: number; body: any }> {
  const headers: Record<string, string> = { 'cf-connecting-ip': nextIp(), ...options.headers };
  if (options.token !== undefined) headers.authorization = `Bearer ${options.token}`;
  if (options.body !== undefined) headers['content-type'] = 'application/json';
  const res = await worker.fetch(`https://worker.test${path}`, { method, headers, body: options.body === undefined ? undefined : JSON.stringify(options.body) });
  const text = await res.text();
  return { status: res.status, body: text === '' ? {} : JSON.parse(text) };
}

async function login(): Promise<string> {
  const name = `tele${Math.floor(Math.random() * 1e9)}`;
  const invite = await api('POST', '/__admin/invite', { headers: { 'x-admin-secret': ADMIN } });
  await api('POST', '/user/register', { body: { username: name, password: PASSWORD, invite: invite.body.code } });
  const res = await api('POST', '/user/login', { body: { username: name, password: PASSWORD } });
  return res.body.token as string;
}

class Peer {
  readonly messages: any[] = [];
  closed: { code: number; reason: string } | undefined;
  private waiters: { match: (m: any) => boolean; resolve: (m: any) => void }[] = [];
  private closeWaiters: ((c: { code: number; reason: string }) => void)[] = [];
  constructor(readonly ws: any) {
    ws.accept();
    ws.addEventListener('message', (event: { data: string }) => {
      const message = JSON.parse(event.data);
      this.messages.push(message);
      this.waiters = this.waiters.filter((w) => (w.match(message) ? (w.resolve(message), false) : true));
    });
    ws.addEventListener('close', (event: { code: number; reason: string }) => {
      this.closed = { code: event.code, reason: event.reason };
      for (const resolve of this.closeWaiters) resolve(this.closed);
    });
  }
  send(message: unknown): void {
    this.ws.send(JSON.stringify(message));
  }
  type(t: string, timeoutMs = 4000): Promise<any> {
    const index = this.messages.findIndex((m) => m.t === t);
    if (index >= 0) return Promise.resolve(this.messages.splice(index, 1)[0]);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`« ${t} » attendu (reçus : ${JSON.stringify(this.messages)})`)), timeoutMs);
      this.waiters.push({
        match: (m) => m.t === t,
        resolve: (m) => {
          clearTimeout(timer);
          this.messages.splice(this.messages.indexOf(m), 1);
          resolve(m);
        },
      });
    });
  }
  whenClosed(timeoutMs = 4000): Promise<{ code: number; reason: string }> {
    if (this.closed !== undefined) return Promise.resolve(this.closed);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('fermeture attendue')), timeoutMs);
      this.closeWaiters.push((c) => {
        clearTimeout(timer);
        resolve(c);
      });
    });
  }
}

async function connect(id: string, token: string): Promise<Peer> {
  const res = await worker.fetch(`https://worker.test/remote/${id}/ws?t=${token}`, { headers: { upgrade: 'websocket', 'cf-connecting-ip': nextIp() } });
  expect(res.status).toBe(101);
  return new Peer((res as unknown as { webSocket: unknown }).webSocket);
}

describe('télécommande sur Workers', () => {
  it('appairage réservé à un compte connecté', async () => {
    expect((await api('POST', '/remote/pair')).status).toBe(401);
  });

  it('QR code → jeton du téléphone → commandes vers l’écran, état vers le téléphone, déconnexion depuis l’écran', async () => {
    const token = await login();
    const pair = await api('POST', '/remote/pair', { token });
    expect(pair.status).toBe(201);
    const { id, token: screenToken } = pair.body;

    const screen = await connect(id, screenToken);
    expect((await screen.type('hello')).remotes).toEqual([]);
    screen.send({ t: 'arm' });
    const armed = await screen.type('armed');

    // Sans la bonne clé : refus. Avec : jeton, et la clé ne resert pas.
    expect((await api('POST', `/remote/${id}/claim`, { body: { k: 'A'.repeat(22), name: 'Pixel' } })).status).toBe(410);
    const claimed = await api('POST', `/remote/${id}/claim`, { body: { k: armed.k, name: 'Pixel 8' } });
    expect(claimed.status).toBe(201);
    expect((await api('POST', `/remote/${id}/claim`, { body: { k: armed.k, name: 'Autre' } })).status).toBe(410);
    expect((await screen.type('remotes')).list).toEqual([{ rid: claimed.body.rid, name: 'Pixel 8', online: false }]);

    const phone = await connect(id, claimed.body.token);
    const hello = await phone.type('hello');
    expect(hello.screen).toBe(true);
    expect((await screen.type('remotes')).list[0].online).toBe(true);

    phone.send({ t: 'cmd', c: { a: 'nav', d: 'left', inject: 'x' } });
    expect(await screen.type('cmd')).toEqual({ t: 'cmd', rid: claimed.body.rid, c: { a: 'nav', d: 'left' } });
    phone.send({ t: 'cmd', c: { a: 'eval' } });
    phone.send({ t: 'cmd', c: { a: 'toggle' } });
    expect((await screen.type('cmd')).c).toEqual({ a: 'toggle' });

    screen.send({ t: 'state', s: { title: 'Matrix', paused: false } });
    expect((await phone.type('state')).s).toEqual({ title: 'Matrix', paused: false });

    // Parcourir : la demande du téléphone arrive à l'écran, la réponse ne va qu'à ce téléphone.
    phone.send({ t: 'cmd', c: { a: 'detail', key: 'movie:603', r: 7 } });
    expect((await screen.type('cmd')).c).toEqual({ a: 'detail', key: 'movie:603', r: 7 });
    screen.send({ t: 'data', rid: claimed.body.rid, d: { kind: 'detail', r: 7, name: 'Matrix' } });
    expect((await phone.type('data')).d).toEqual({ kind: 'detail', r: 7, name: 'Matrix' });

    screen.send({ t: 'revoke', rid: claimed.body.rid });
    expect((await phone.whenClosed()).code).toBe(4003);
    const again = await worker.fetch(`https://worker.test/remote/${id}/ws?t=${claimed.body.token}`, { headers: { upgrade: 'websocket', 'cf-connecting-ip': nextIp() } });
    const refused = new Peer((again as unknown as { webSocket: unknown }).webSocket);
    expect((await refused.whenClosed()).code).toBe(4001);
  });

  it('jeton inconnu refusé (4001), appairage inconnu effacé (4010)', async () => {
    const token = await login();
    const { body } = await api('POST', '/remote/pair', { token });
    const bad = await worker.fetch(`https://worker.test/remote/${body.id}/ws?t=${'B'.repeat(43)}`, { headers: { upgrade: 'websocket', 'cf-connecting-ip': nextIp() } });
    expect((await new Peer((bad as unknown as { webSocket: unknown }).webSocket).whenClosed()).code).toBe(4001);
    const unknown = await worker.fetch(`https://worker.test/remote/${'C'.repeat(22)}/ws?t=${'B'.repeat(43)}`, { headers: { upgrade: 'websocket', 'cf-connecting-ip': nextIp() } });
    expect((await new Peer((unknown as unknown as { webSocket: unknown }).webSocket).whenClosed()).code).toBe(4010);
    const missing = await api('POST', `/remote/${'C'.repeat(22)}/claim`, { body: { k: 'A'.repeat(22) } });
    expect(missing.status).toBe(404);
  });
});
