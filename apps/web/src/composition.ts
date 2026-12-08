/* Racine de composition du réseau : les domaines sans accès réseau propre (modèles, dictionnaire, visages) reçoivent
 * l'adaptateur de data/network.ts. Appelé par boot.ts au démarrage, et par les tests avec leur propre adaptateur. */
import { httpFetch } from './data/network';
import { provideFetch as provideFacesFetch } from './faces/net';
import { provideFetch as provideModelsFetch } from './ml/net';

type Fetch = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

export function wireNetwork(adapter: Fetch = httpFetch): void {
  provideModelsFetch(adapter);
  provideFacesFetch(adapter);
}
