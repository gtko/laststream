import type { DurableObjectState, WebSocket as CfWebSocket } from '@cloudflare/workers-types';
import { DurableObject } from 'cloudflare:workers';
import { type AdminOperation, runAdminOperation } from '../../admin/routes.js';
import { type SqlStats, sqlStatsOf } from '../../admin/ops-stats.js';
import { logRefusal } from '../../rate-limit-shared.js';
import { connectionsToEvict, createSlidingWindow } from '../../ws-limits.js';
import { AdminStore } from '../../user/admin-store.js';
import { migrate } from '../../user/migrations.js';
import { MetaStore } from '../../user/meta-store.js';
import { reminderFrames } from '../../user/social-evenings-live.js';
import { PushStore } from '../../user/push/store.js';
import { RecoStore } from '../../user/reco/store.js';
import { DeviceLoginStore } from '../../user/device-login/store.js';
import { EveningStore } from '../../user/social-evenings-store.js';
import { SkipSegmentStore } from '../../user/skip-segments.js';
import { SocialStore } from '../../user/social-store.js';
import type { SocialEvent } from '../../user/social-v2-events.js';
import {
  isOversizedLiveFrame,
  LIVE_PONG_FRAME,
  liveEnvelopes,
  parseLiveClientFrame,
  SOCIAL_LIVE_BINARY_FRAME,
  SOCIAL_LIVE_EXP_HEADER,
  SOCIAL_LIVE_FRAME_TOO_LARGE,
  SOCIAL_LIVE_MAX_PER_PID,
  SOCIAL_LIVE_NONCE_HEADER,
  SOCIAL_LIVE_PID_HEADER,
  SOCIAL_LIVE_RATE_LIMITED,
  SOCIAL_LIVE_REPLACED,
} from '../../user/social-v2-live.js';
import { consumeLiveTicketNonce, isLiveEligible } from '../../user/social-v2-live-tickets.js';
import { SocialV2Store } from '../../user/social-v2-store.js';
import { SocialV3Store } from '../../user/social-v3-store.js';
import { ForumStore } from '../../forum/store.js';
import type { SqlDb } from '../../user/sql.js';
import { UserStore } from '../../user/store.js';
import { durableObjectSql } from './sql.js';

/** Constructeur de paires WebSocket de l'exécution Workers (non déclaré par les types retenus ici). */
declare const WebSocketPair: new () => { 0: CfWebSocket; 1: CfWebSocket };

/** Trames client par profil sur une minute glissante : au-delà, la connexion est fermée (4008). Le ping n'en consomme qu'une. */
const LIVE_FRAMES_PER_MINUTE = 30;
const liveFrameLimit = createSlidingWindow(LIVE_FRAMES_PER_MINUTE, 60_000);

/**
 * Données attachées à chaque socket du flux social (survivent à l'hibernation). Ordre d'ouverture : `openedAt` (ms) puis
 * `seq` (départage des connexions ouvertes dans la même milliseconde). `evicted` : fermée par éviction, plus recomptée.
 */
interface LiveAttachment {
  pid: string;
  openedAt: number;
  seq: number;
  evicted?: boolean;
}

/** Ferme une connexion évincée (la plus ancienne du profil) ; elle n'est plus comptée même si elle reste listée. */
function evictLive(ws: CfWebSocket, attachment: LiveAttachment): void {
  try {
    ws.serializeAttachment({ ...attachment, evicted: true });
  } catch {
    // déjà fermée
  }
  closeQuietly(ws, SOCIAL_LIVE_REPLACED, 'replaced');
}

/** Ferme sans lever : la socket peut déjà être fermée. */
function closeQuietly(ws: CfWebSocket, code: number, reason: string): void {
  try {
    ws.close(code, reason);
  } catch {
    // déjà fermée
  }
}

/** Envoie sans lever : la socket peut être en cours de fermeture. */
function sendQuietly(ws: CfWebSocket, frame: string): void {
  try {
    ws.send(frame);
  } catch {
    // socket en cours de fermeture
  }
}

/** Méthodes des stores jamais exposées en RPC (internes ou propres à l'hôte). */
const HIDDEN = new Set(['constructor', 'transaction', 'close', 'updateProfileFields', 'createSession', 'openSession', 'tick', 'wakeAt']);

function callableNames(prototype: object): Set<string> {
  return new Set(Object.getOwnPropertyNames(prototype).filter((name) => !HIDDEN.has(name)));
}

const USER_METHODS = callableNames(UserStore.prototype);
const SKIP_METHODS = callableNames(SkipSegmentStore.prototype);
const SOCIAL_METHODS = callableNames(SocialStore.prototype);
const SOCIAL_V2_METHODS = callableNames(SocialV2Store.prototype);
const SOCIAL_V3_METHODS = callableNames(SocialV3Store.prototype);
const SOCIAL_EVENINGS_METHODS = callableNames(EveningStore.prototype);
const ADMIN_METHODS = callableNames(AdminStore.prototype);
const META_METHODS = callableNames(MetaStore.prototype);
const FORUM_METHODS = callableNames(ForumStore.prototype);
const PUSH_METHODS = callableNames(PushStore.prototype);
const RECO_METHODS = callableNames(RecoStore.prototype);
const DEVICE_LOGIN_METHODS = callableNames(DeviceLoginStore.prototype);

function dispatch(target: object, allowed: ReadonlySet<string>, method: string, args: unknown[]): unknown {
  if (!allowed.has(method)) throw new Error(`méthode inconnue : ${method}`);
  return (target as Record<string, (...a: unknown[]) => unknown>)[method]?.(...args);
}

/**
 * Durable Object des données utilisateur : base SQLite du DO (comptes, sessions, profils, bibliothèque, progression,
 * suivis, notes, réglages, segments de saut). Mêmes stores et mêmes migrations que le serveur Node, appelés en RPC par
 * le Worker (voir user-backend.ts). Un seul objet global nommé « users » : toutes les requêtes passent par lui, une à
 * la fois (limite : quelques centaines de requêtes par seconde, 10 Go de données). Au-delà, partitionner par compte.
 */
export class UserStoreDO extends DurableObject {
  private readonly users: UserStore;
  private readonly skips: SkipSegmentStore;
  private readonly socialStore: SocialStore;
  private readonly socialV2Store: SocialV2Store;
  private readonly socialV3Store: SocialV3Store;
  private readonly eveningStore: EveningStore;
  private readonly adminStore: AdminStore;
  private readonly metaStore: MetaStore;
  private readonly forumStore: ForumStore;
  private readonly pushStore: PushStore;
  private readonly recoStore: RecoStore;
  private readonly deviceLoginStore: DeviceLoginStore;
  private readonly db: SqlDb;
  /** Rang d'ouverture des connexions de cette instance (départage, voir LiveAttachment). */
  private liveSeq = 0;

  constructor(ctx: DurableObjectState, env: unknown) {
    super(ctx, env as never);
    const db = durableObjectSql(ctx.storage);
    this.db = db;
    // Migrations avant toute requête.
    void ctx.blockConcurrencyWhile(() => {
      migrate(db);
      return Promise.resolve();
    });
    this.users = new UserStore(db);
    this.skips = new SkipSegmentStore(db);
    this.socialStore = new SocialStore(db);
    this.socialV2Store = new SocialV2Store(db);
    this.socialV3Store = new SocialV3Store(db);
    this.eveningStore = new EveningStore(db);
    this.adminStore = new AdminStore(db);
    this.metaStore = new MetaStore(db);
    this.forumStore = new ForumStore(db);
    this.pushStore = new PushStore(db);
    this.recoStore = new RecoStore(db);
    this.deviceLoginStore = new DeviceLoginStore(db);
    // Réveil réveillé ou redémarré : des soirées à venir peuvent attendre un rappel (l'alarme survit, mais on la recale).
    void ctx.blockConcurrencyWhile(() => this.armEveningAlarm());
  }

  /** Appelle une méthode de UserStore. */
  user(method: string, args: unknown[]): unknown {
    return dispatch(this.users, USER_METHODS, method, args);
  }

  /** Appelle une méthode de SkipSegmentStore. */
  skip(method: string, args: unknown[]): unknown {
    return dispatch(this.skips, SKIP_METHODS, method, args);
  }

  /** Appelle une méthode de SocialStore (parrainage, amis, présence, masqués, annuaire des salons). */
  social(method: string, args: unknown[]): unknown {
    return dispatch(this.socialStore, SOCIAL_METHODS, method, args);
  }

  /** Appelle une méthode de SocialV2Store (identités par profil, amitiés et foyer, présence, bibliothèque et historique). */
  socialV2(method: string, args: unknown[]): unknown {
    return dispatch(this.socialV2Store, SOCIAL_V2_METHODS, method, args);
  }

  /** Appelle une méthode de SocialV3Store (partage multiple, liens publics, listes partagées). */
  socialV3(method: string, args: unknown[]): unknown {
    return dispatch(this.socialV3Store, SOCIAL_V3_METHODS, method, args);
  }

  /** Appelle une méthode de ForumStore (forum communautaire). */
  forum(method: string, args: unknown[]): unknown {
    return dispatch(this.forumStore, FORUM_METHODS, method, args);
  }

  /** Appelle une méthode de PushStore (notifications push : abonnements des appareils, envois déjà faits). */
  push(method: string, args: unknown[]): unknown {
    return dispatch(this.pushStore, PUSH_METHODS, method, args);
  }

  /** Appelle une méthode de RecoStore (recommandations : signaux, goût de chaque profil, classement). */
  reco(method: string, args: unknown[]): unknown {
    return dispatch(this.recoStore, RECO_METHODS, method, args);
  }

  /** Appelle une méthode de DeviceLoginStore (connexion d'un appareil par QR code). */
  deviceLogin(method: string, args: unknown[]): unknown {
    return dispatch(this.deviceLoginStore, DEVICE_LOGIN_METHODS, method, args);
  }

  /** Appelle une méthode d'EveningStore (soirées planifiées : soirées, séries, invitations, réponses, rappels). */
  async socialEvenings(method: string, args: unknown[]): Promise<unknown> {
    const result = dispatch(this.eveningStore, SOCIAL_EVENINGS_METHODS, method, args);
    // Toute écriture peut avancer ou retarder le prochain rappel : l'alarme est recalée (idempotent, un seul réveil posé).
    if (method !== 'get' && method !== 'list') await this.armEveningAlarm();
    return result;
  }

  /**
   * Alarme des soirées : émet les rappels T-15 min, complète les séries, purge les soirées anciennes, puis repose l'alarme.
   * Idempotente : `tick` marque chaque rappel dans sa transaction avant de le renvoyer, donc un réveil rejoué n'en émet aucun.
   */
  async alarm(): Promise<void> {
    const outcome = this.eveningStore.tick(Date.now());
    for (const frame of reminderFrames(outcome)) this.liveBroadcast(frame.pids, frame.event);
    await this.armEveningAlarm(outcome.nextWake);
  }

  /** Pose l'alarme au prochain réveil utile (ou la retire s'il n'y en a pas) ; sans changement, ne réécrit rien. */
  private async armEveningAlarm(wake: number | null = this.eveningStore.wakeAt(Date.now())): Promise<void> {
    const current = await this.ctx.storage.getAlarm();
    if (wake === null) {
      if (current !== null) await this.ctx.storage.deleteAlarm();
      return;
    }
    if (current !== wake) await this.ctx.storage.setAlarm(wake);
  }

  /** Appelle une méthode d'AdminStore (administration : comptes, réglages, audit, signalements). Réservé aux routes /admin et aux salons. */
  manage(method: string, args: unknown[]): unknown {
    return dispatch(this.adminStore, ADMIN_METHODS, method, args);
  }

  /** Appelle une méthode de MetaStore (index des fiches partagées, R2). */
  meta(method: string, args: unknown[]): unknown {
    return dispatch(this.metaStore, META_METHODS, method, args);
  }

  /** Migration des données (route /__admin/, protégée par ADMIN_SECRET côté Worker) : voir admin/routes.ts. */
  admin(operation: AdminOperation): Promise<unknown> {
    return runAdminOperation(this.db, operation, this.socialStore);
  }

  /** Taille de la base SQLite et lignes par table, pour /admin/storage (lecture seule ; taille null si indisponible). */
  opsSqlStats(): SqlStats {
    let sizeBytes: number | null;
    try {
      sizeBytes = this.ctx.storage.sql.databaseSize;
    } catch {
      sizeBytes = null;
    }
    return sqlStatsOf(this.db, sizeBytes);
  }

  /** Sonde de /health (lecture seule) : la base du Durable Object répond. */
  healthPing(): boolean {
    this.db.prepare('SELECT 1').get();
    return true;
  }

  // Flux temps réel social (GET /user/social/live)

  /**
   * Mise à niveau du flux social. Le Worker a déjà vérifié le ticket et posé l'en-tête interne du profil. Jusqu'à
   * SOCIAL_LIVE_MAX_PER_PID connexions par profil ; au-delà, les plus anciennes sont fermées (4000). API d'hibernation :
   * une socket est étiquetée par son pid.
   */
  fetch(request: Request): Response {
    const pid = request.headers.get(SOCIAL_LIVE_PID_HEADER);
    if (pid === null || request.headers.get('upgrade')?.toLowerCase() !== 'websocket') {
      return new Response(JSON.stringify({ error: 'upgrade_required' }), { status: 426, headers: { 'content-type': 'application/json' } });
    }
    // Profil supprimé ou devenu enfant depuis l'émission du ticket : refus (le ticket n'est pas consommé).
    if (!isLiveEligible(this.db, pid)) {
      return new Response(JSON.stringify({ error: 'forbidden' }), { status: 403, headers: { 'content-type': 'application/json' } });
    }
    // Usage unique : le Worker pose nonce et échéance (en-têtes toujours écrasés) ; un nonce rejoué est refusé.
    const nonce = request.headers.get(SOCIAL_LIVE_NONCE_HEADER);
    const exp = Number(request.headers.get(SOCIAL_LIVE_EXP_HEADER));
    if (nonce === null || !consumeLiveTicketNonce(this.db, nonce, exp, Date.now())) {
      return new Response(JSON.stringify({ error: 'invalid_ticket' }), { status: 401, headers: { 'content-type': 'application/json' } });
    }
    // Place pour la nouvelle : au plus MAX - 1 connexions gardées ; les plus anciennes du profil sont évincées (4000).
    const kept = this.ctx
      .getWebSockets(pid)
      .map((ws) => ({ ws, attachment: ws.deserializeAttachment() as LiveAttachment | null }))
      .filter((entry): entry is { ws: CfWebSocket; attachment: LiveAttachment } => entry.attachment !== null && entry.attachment.evicted !== true)
      .sort((a, b) => a.attachment.openedAt - b.attachment.openedAt || a.attachment.seq - b.attachment.seq);
    const evicted = connectionsToEvict(kept.map((entry) => ({ ...entry, ...entry.attachment })), SOCIAL_LIVE_MAX_PER_PID);
    if (evicted.length > 0) logRefusal('socialLiveConnections', 'evicted');
    for (const { ws, attachment } of evicted) evictLive(ws, attachment);
    const pair = new WebSocketPair();
    const client = pair[0];
    const server = pair[1];
    const attachment: LiveAttachment = { pid, openedAt: Date.now(), seq: ++this.liveSeq };
    server.serializeAttachment(attachment);
    this.ctx.acceptWebSocket(server, [pid]);
    return new Response(null, { status: 101, webSocket: client } as ResponseInit);
  }

  /**
   * Diffuse un événement social aux sockets des profils de l'audience (une trame identique par destinataire, voir
   * social-v2-live.ts). Appelé par le Worker après chaque écriture sociale ; sans socket, sans effet.
   */
  liveBroadcast(audience: string[], event: SocialEvent): void {
    for (const { pid, frame } of liveEnvelopes(audience, event)) {
      for (const ws of this.ctx.getWebSockets(pid)) sendQuietly(ws, frame);
    }
  }

  /**
   * Trames client : `{ t: "ping" }` reçoit `{ t: "pong" }`. Le débit est compté avant tout autre test (type compris) ;
   * trame non texte : fermée (4003) ; trop grosse : fermée (4013) ; invalide : ignorée.
   */
  webSocketMessage(ws: CfWebSocket, message: string | ArrayBuffer): void {
    const attachment = ws.deserializeAttachment() as LiveAttachment | null;
    if (attachment === null) return;
    if (!liveFrameLimit(attachment.pid)) {
      logRefusal('socialLiveFrames', 'close');
      closeQuietly(ws, SOCIAL_LIVE_RATE_LIMITED, 'rate_limited');
      return;
    }
    if (typeof message !== 'string') {
      closeQuietly(ws, SOCIAL_LIVE_BINARY_FRAME, 'binary_frame');
      return;
    }
    if (isOversizedLiveFrame(message)) {
      closeQuietly(ws, SOCIAL_LIVE_FRAME_TOO_LARGE, 'frame_too_large');
      return;
    }
    if (parseLiveClientFrame(message) === 'ping') sendQuietly(ws, LIVE_PONG_FRAME);
  }

  /** Fermeture par le client : la poignée de fermeture est menée à terme (codes 1005 et 1006 non renvoyables). */
  webSocketClose(ws: CfWebSocket, code: number, reason: string): void {
    closeQuietly(ws, code === 1005 || code === 1006 ? 1000 : code, reason);
  }
}
