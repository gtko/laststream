import { type Context, Hono } from 'hono';

/** Liaisons fournies par l'adaptateur Node (@hono/node-server) : seule la socket entrante nous intéresse. */
interface ServerBindings {
  incoming?: { socket?: { remoteAddress?: string } };
  /** Adresse IP du client fournie par l'hôte (Workers : en-tête CF-Connecting-IP posé par Cloudflare). */
  clientIp?: string;
  /** Pays du client fourni par l'hôte (Workers : request.cf.country). Absent hors Cloudflare (Node). */
  country?: string;
  /** Numéro d'AS de l'opérateur du client (Workers : request.cf.asn). Absent hors Cloudflare. */
  asn?: number;
  /** Nom de l'opérateur du client (Workers : request.cf.asOrganization). Absent hors Cloudflare. */
  asOrg?: string;
}

/** Réseau du client vu par Cloudflare : direct (request.cf) ou transmis par le relais authentifié. */
interface ClientNetwork {
  asn?: number;
  asOrg?: string;
  country?: string;
}

/** Variables posées par les middlewares communs. */
interface AppVariables {
  /** Adresse IP du client (socket, relais de confiance ou relais authentifié), ou undefined si inconnue. */
  ip: string | undefined;
  /** Vrai si la requête vient du relais authentifié (LASTADDON_EDGE_SECRET). */
  edge: boolean;
  /** Opérateur et pays du client (page des clés bêta) : vide hors Cloudflare. */
  net: ClientNetwork;
  /** Corps JSON décodé (undefined si la requête n'en porte pas ou n'est pas en JSON). */
  body: unknown;
  /** Corps JSON brut (texte), tel que reçu : sert à vérifier une signature (webhook Stripe). */
  rawBody?: string;
  /** Nature de l'erreur interne en cours (nom et message de l'exception) : lue par les métriques, jamais renvoyée au client. */
  failure?: string;
  /** Service extérieur en cause quand une réponse 5xx vient de sa panne (TMDB, OpenRouter…) : hors taux d'erreurs du serveur. */
  thirdParty?: string;
}

/** Environnement Hono de l'application : liaisons de l'hôte et variables des middlewares. */
export type AppEnv = { Bindings: ServerBindings; Variables: AppVariables };
export type App = Hono<AppEnv>;
export type Ctx = Context<AppEnv>;

/** Nouvelle application Hono : routes insensibles au slash final (comme Express). */
export function newApp(): App {
  return new Hono<AppEnv>({ strict: false });
}
