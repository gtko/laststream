/*
 * Port réseau de l'application : le seul endroit, hors des adaptateurs (data/, sources/, mediaServers/, relay/), d'où
 * partent les requêtes HTTP et les connexions WebSocket. Les autres domaines passent par ces deux fonctions, ce qui
 * garde un point unique à remplacer dans les tests ou à instrumenter.
 */

/** Requête HTTP (même signature que `fetch`). */
export function httpFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  return fetch(input, init);
}

/** Connexion WebSocket. */
export function openSocket(url: string | URL): WebSocket {
  return new WebSocket(url);
}
