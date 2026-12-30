type Fetch = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

let adapter: Fetch | null = null;

export function provideFetch(fn: Fetch): void {
  adapter = fn;
}

export function netFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  return adapter ? adapter(input, init) : Promise.reject(new Error('network_not_provided'));
}
