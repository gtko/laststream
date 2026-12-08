/*
 * Port réseau du domaine : il n'appelle pas le réseau lui-même. La racine de composition (boot.ts) y branche l'adaptateur
 * (data/network.ts) au démarrage ; les tests y branchent le leur.
 */
type Fetch = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

let adapter: Fetch | null = null;

/** Branche l'adaptateur réseau (une fois, au démarrage). */
export function provideFetch(fn: Fetch): void {
  adapter = fn;
}

/** Requête HTTP par l'adaptateur branché ; refusée tant qu'aucun n'est branché. */
export function netFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  return adapter ? adapter(input, init) : Promise.reject(new Error('network_not_provided'));
}
