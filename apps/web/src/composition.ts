import { httpFetch } from './data/network';
import { provideFetch as provideFacesFetch } from './faces/net';
import { provideFetch as provideModelsFetch } from './ml/net';

type Fetch = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

export function wireNetwork(adapter: Fetch = httpFetch): void {
  provideModelsFetch(adapter);
  provideFacesFetch(adapter);
}
