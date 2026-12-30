import { type Context, Hono } from 'hono';

interface ServerBindings {
  incoming?: { socket?: { remoteAddress?: string } };
  clientIp?: string;
  country?: string;
  asn?: number;
  asOrg?: string;
}

interface ClientNetwork {
  asn?: number;
  asOrg?: string;
  country?: string;
}

interface AppVariables {
  ip: string | undefined;
  edge: boolean;
  net: ClientNetwork;
  body: unknown;
  rawBody?: string;
  failure?: string;
  thirdParty?: string;
}

export type AppEnv = { Bindings: ServerBindings; Variables: AppVariables };
export type App = Hono<AppEnv>;
export type Ctx = Context<AppEnv>;

export function newApp(): App {
  return new Hono<AppEnv>({ strict: false });
}
