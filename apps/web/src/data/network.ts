export function httpFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  return fetch(input, init);
}

export function openSocket(url: string | URL): WebSocket {
  return new WebSocket(url);
}
