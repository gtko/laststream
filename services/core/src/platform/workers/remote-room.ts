import type { DurableObjectState, WebSocket as CfWebSocket } from '@cloudflare/workers-types';
import { DurableObject } from 'cloudflare:workers';
import { REMOTE_TOKEN_HEADER } from '../../remote/backend.js';
import { type ClaimResult, type PairData, type Role, arm, isRemoteOf, authenticate, claim, createPair, pairExpired, pruneRemotes, remoteList } from '../../remote/pairing.js';
import { MAX_FRAME_CHARS, REMOTE_CLOSE, parsePhoneMessage, parseScreenMessage } from '../../remote/protocol.js';
import { refusedSocket } from '../../party/refuse.js';
import { logRefusal } from '../../rate-limit-shared.js';
import { createSlidingWindow } from '../../ws-limits.js';

/** Constructeur de paires WebSocket de l'exécution Workers (non déclaré par les types retenus ici). */
declare const WebSocketPair: new () => { 0: CfWebSocket; 1: CfWebSocket };

const WS_OPEN = 1;
/** Ménage quotidien : téléphones inactifs, appairage abandonné. */
const SWEEP_MS = 24 * 3_600_000;
/** Activité notée au plus une fois par période (évite une écriture par commande). */
const SEEN_STEP_MS = 10 * 60_000;
/** Trames par connexion sur 10 s : un doigt rapide sur les flèches reste loin de ce plafond. */
const FRAMES_PER_WINDOW = 120;
const FRAME_WINDOW_MS = 10_000;

type Attachment = Role & { connId: string };

/**
 * Appairage écran ↔ téléphones (LAST-1690) : un Durable Object par appairage, WebSocket avec l'API d'hibernation. Le DO
 * relaie les commandes vérifiées des téléphones vers l'écran, et l'état de lecture de l'écran vers les téléphones ; la
 * logique d'appairage vit dans src/remote/core.ts.
 */
export class RemoteRoom extends DurableObject {
  private data: PairData | undefined;
  /** Dernier état publié par l'écran (mémoire seule : l'écran le republie quand un téléphone arrive). */
  private lastState: Record<string, unknown> | null = null;
  private readonly frames = createSlidingWindow(FRAMES_PER_WINDOW, FRAME_WINDOW_MS);

  constructor(ctx: DurableObjectState, env: unknown) {
    super(ctx, env as never);
    void ctx.blockConcurrencyWhile(async () => {
      this.data = await this.ctx.storage.get<PairData>('pair');
    });
  }

  // Appels RPC du Worker

  async init(accountId: string, screenToken: string): Promise<'ok' | 'exists'> {
    if (this.data !== undefined) return 'exists';
    this.data = createPair(accountId, screenToken, Date.now());
    await this.save();
    await this.ctx.storage.setAlarm(Date.now() + SWEEP_MS);
    return 'ok';
  }

  async claim(key: string, name: string): Promise<ClaimResult | { ok: false; reason: 'not_found' }> {
    const data = this.data;
    if (data === undefined || pairExpired(data, Date.now())) return { ok: false, reason: 'not_found' };
    const result = claim(data, key, name, Date.now());
    await this.save();
    // L'écran affiche le nouveau téléphone (et retire le QR code, devenu inutile).
    if (result.ok) this.notifyScreen();
    return result;
  }

  // WebSocket

  async fetch(request: Request): Promise<Response> {
    const data = this.data;
    if (data === undefined) return refusedSocket(REMOTE_CLOSE.ended, 'ended');
    const now = Date.now();
    const role = authenticate(data, request.headers.get(REMOTE_TOKEN_HEADER) ?? '', now);
    if (role === undefined) return refusedSocket(REMOTE_CLOSE.unauthorized, 'unauthorized');

    // Une nouvelle connexion remplace la précédente du même écran ou du même téléphone.
    for (const old of this.sockets()) {
      const a = old.deserializeAttachment() as Attachment | null;
      if (a !== null && a.role === role.role && (role.role === 'screen' || (a.role === 'remote' && a.rid === role.rid))) old.close(REMOTE_CLOSE.replaced, 'replaced');
    }
    const pair = new WebSocketPair();
    const server = pair[1];
    const attachment: Attachment = { ...role, connId: crypto.randomUUID() };
    this.ctx.acceptWebSocket(server as never);
    server.serializeAttachment(attachment);

    if (role.role === 'screen') {
      data.screenSeen = now;
      await this.save();
      this.send(server, { t: 'hello', role: 'screen', remotes: remoteList(data, this.onlineRemotes()) });
      this.broadcastRemotes({ t: 'screen', online: true });
    } else {
      const entry = data.remotes[role.rid];
      if (entry !== undefined) entry.seen = now;
      await this.save();
      this.send(server, { t: 'hello', role: 'remote', rid: role.rid, name: role.name, screen: this.screenSocket() !== undefined, state: this.lastState });
      this.notifyScreen();
    }
    return new Response(null, { status: 101, webSocket: pair[0] } as ResponseInit);
  }

  async webSocketMessage(ws: CfWebSocket, message: string | ArrayBuffer): Promise<void> {
    const data = this.data;
    const a = ws.deserializeAttachment() as Attachment | null;
    if (data === undefined || a === null) {
      ws.close(REMOTE_CLOSE.ended, 'ended');
      return;
    }
    if (!this.frames(a.connId)) {
      logRefusal('remoteFrames', 'close');
      ws.close(REMOTE_CLOSE.flood, 'rate_limited');
      return;
    }
    if (typeof message !== 'string' || message.length > MAX_FRAME_CHARS) {
      ws.close(1009, 'frame_too_large');
      return;
    }
    const now = Date.now();
    if (a.role === 'screen') {
      const m = parseScreenMessage(message);
      if (m === undefined) return;
      switch (m.t) {
        case 'ping':
          this.send(ws, { t: 'pong' });
          break;
        case 'arm': {
          const { key, exp } = arm(data, now);
          await this.save();
          this.send(ws, { t: 'armed', k: key, exp });
          break;
        }
        case 'state':
          this.lastState = m.s;
          this.broadcastRemotes({ t: 'state', s: m.s });
          if (now - data.screenSeen > SEEN_STEP_MS) {
            data.screenSeen = now;
            await this.save();
          }
          break;
        // Réponse « Parcourir » : au seul téléphone qui l'a demandée.
        case 'data': for (const r of this.sockets()) if (isRemoteOf(r.deserializeAttachment() as Attachment | null, m.rid)) this.send(r, { t: 'data', d: m.d }); break;
        case 'revoke':
          await this.revoke(m.rid === '' ? [] : [m.rid]);
          break;
        case 'revokeAll':
          await this.revoke(Object.keys(data.remotes));
          break;
      }
      return;
    }
    // Téléphone dont le jeton a été retiré entre-temps : la connexion se ferme.
    const entry = data.remotes[a.rid];
    if (entry === undefined) {
      ws.close(REMOTE_CLOSE.revoked, 'revoked');
      return;
    }
    const m = parsePhoneMessage(message);
    if (m === undefined) return;
    if (m.t === 'ping') {
      this.send(ws, { t: 'pong' });
      return;
    }
    if (now - entry.seen > SEEN_STEP_MS) {
      entry.seen = now;
      await this.save();
    }
    const screen = this.screenSocket();
    if (screen === undefined) this.send(ws, { t: 'screen', online: false });
    else this.send(screen, { t: 'cmd', rid: a.rid, c: m.c });
  }

  async webSocketClose(ws: CfWebSocket, code: number, reason: string): Promise<void> {
    try {
      ws.close(code === 1005 || code === 1006 ? 1000 : code, reason);
    } catch {
      // déjà fermée
    }
    this.disconnected(ws);
  }

  webSocketError(ws: CfWebSocket): void {
    this.disconnected(ws);
  }

  private disconnected(ws: CfWebSocket): void {
    const a = ws.deserializeAttachment() as Attachment | null;
    if (a === null) return;
    if (a.role === 'screen') {
      if (this.screenSocket(ws) === undefined) {
        this.lastState = null;
        this.broadcastRemotes({ t: 'screen', online: false });
      }
    } else {
      this.notifyScreen(ws);
    }
  }

  /** Ménage : appairage abandonné effacé, téléphones inactifs retirés. */
  async alarm(): Promise<void> {
    const data = this.data;
    if (data === undefined) return;
    const now = Date.now();
    if (pairExpired(data, now)) {
      for (const ws of this.sockets()) ws.close(REMOTE_CLOSE.ended, 'ended');
      this.data = undefined;
      await this.ctx.storage.deleteAll();
      return;
    }
    if (pruneRemotes(data, now)) {
      await this.save();
      this.notifyScreen();
    }
    await this.ctx.storage.setAlarm(now + SWEEP_MS);
  }

  // Outils

  private async revoke(rids: readonly string[]): Promise<void> {
    const data = this.data;
    if (data === undefined) return;
    const gone = new Set(rids.filter((rid) => data.remotes[rid] !== undefined));
    if (gone.size === 0) return;
    for (const rid of gone) delete data.remotes[rid];
    await this.save();
    for (const ws of this.sockets()) {
      const a = ws.deserializeAttachment() as Attachment | null;
      if (a !== null && a.role === 'remote' && gone.has(a.rid)) ws.close(REMOTE_CLOSE.revoked, 'revoked');
    }
    this.notifyScreen();
  }

  private async save(): Promise<void> {
    if (this.data !== undefined) await this.ctx.storage.put('pair', this.data);
  }

  private sockets(except?: CfWebSocket): CfWebSocket[] {
    return (this.ctx.getWebSockets() as unknown as CfWebSocket[]).filter((ws) => ws !== except && ws.readyState === WS_OPEN);
  }

  private screenSocket(except?: CfWebSocket): CfWebSocket | undefined {
    return this.sockets(except).find((ws) => (ws.deserializeAttachment() as Attachment | null)?.role === 'screen');
  }

  private onlineRemotes(except?: CfWebSocket): Set<string> {
    const online = new Set<string>();
    for (const ws of this.sockets(except)) {
      const a = ws.deserializeAttachment() as Attachment | null;
      if (a !== null && a.role === 'remote') online.add(a.rid);
    }
    return online;
  }

  private notifyScreen(except?: CfWebSocket): void {
    const data = this.data;
    const screen = this.screenSocket(except);
    if (data === undefined || screen === undefined) return;
    this.send(screen, { t: 'remotes', list: remoteList(data, this.onlineRemotes(except)), armed: data.arm !== null });
  }

  private broadcastRemotes(msg: object): void {
    for (const ws of this.sockets()) {
      if ((ws.deserializeAttachment() as Attachment | null)?.role === 'remote') this.send(ws, msg);
    }
  }

  private send(ws: CfWebSocket, msg: object): void {
    try {
      ws.send(JSON.stringify(msg));
    } catch {
      // socket en cours de fermeture
    }
  }
}
