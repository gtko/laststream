import type { UiAssets } from '../types.js';
import type { AssetsFetcher } from './env.js';

export function createWorkersUiAssets(assets: AssetsFetcher): UiAssets {
  return {
    async serve(request, pathname) {
      const url = new URL(request.url);
      url.pathname = pathname;
      url.search = '';
      const response = await assets.fetch(new Request(url, { method: request.method, headers: request.headers }));
      if (response.status === 404) return null;
      return response;
    },
  };
}
