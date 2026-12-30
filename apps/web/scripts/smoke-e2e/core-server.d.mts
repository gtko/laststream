export interface CoreServer {
  base: string;
  ready: Promise<void>;
  stop(): void;
}
export function startCoreServer(port: number, env?: Record<string, string>): CoreServer;
