import { demoState } from '../demoBoot';
import { applyUpdate, currentBuild, fetchDeployedBuild, hasNewBuild } from '../data/uiUpdate';

const KEY = 'ls-stale-build-reload';

export interface StaleBuildDeps {
  fetchImpl?: typeof fetch;
  storage?: Pick<Storage, 'getItem' | 'setItem'>;
  current?: string;
  online?: boolean;
  apply?: () => Promise<void> | void;
  demo?: boolean;
}

export async function reloadIfNewBuild(deps: StaleBuildDeps = {}): Promise<boolean> {
  const online = deps.online ?? globalThis.navigator?.onLine !== false;
  const demo = deps.demo ?? demoState.flags.on;
  if (!online || demo) return false;
  const deployed = await fetchDeployedBuild(deps.fetchImpl);
  if (!hasNewBuild(deps.current ?? currentBuild(), deployed)) return false;
  try {
    const storage = deps.storage ?? globalThis.sessionStorage;
    if (storage.getItem(KEY) === deployed) return false;
    storage.setItem(KEY, deployed as string);
  } catch (_) { return false; }
  await (deps.apply ?? applyUpdate)();
  return true;
}
