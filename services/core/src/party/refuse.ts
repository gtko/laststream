interface PairServerSocket {
  accept(): void;
  close(code?: number, reason?: string): void;
}

declare const WebSocketPair: new () => { 0: unknown; 1: PairServerSocket };

export function refusedSocket(code: number, reason: string): Response {
  const pair = new WebSocketPair();
  const server = pair[1];
  server.accept();
  server.close(code, reason);
  return new Response(null, { status: 101, webSocket: pair[0] } as ResponseInit);
}
