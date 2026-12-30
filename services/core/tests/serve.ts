import { createServer, type Server } from 'node:http';
import { getRequestListener } from '@hono/node-server';
import type { App } from '../src/http/app-env.js';

export function serveApp(app: App, port = 0, hostname?: string): Server {
  const server = createServer(getRequestListener(app.fetch, { overrideGlobalObjects: false }));
  server.listen(port, hostname);
  return server;
}
