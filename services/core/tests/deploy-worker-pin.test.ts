import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');

const bunLock = JSON.parse(read('../../../bun.lock').replace(/,(\s*[}\]])/g, '$1')) as {
  packages: Record<string, [string, ...unknown[]]>;
};
const lockedWrangler = bunLock.packages.wrangler?.[0]?.replace(/^wrangler@/, '');

describe('deploy-worker : wrangler épinglé sur la version du lockfile', () => {
  it('WRANGLER vaut wrangler@<version exacte de bun.lock>', () => {
    const pinned = /^const WRANGLER = 'wrangler@([^']+)';$/m.exec(read('../scripts/deploy-worker.mjs'))?.[1];
    expect(lockedWrangler).toMatch(/^\d+\.\d+\.\d+$/);
    expect(pinned).toBe(lockedWrangler);
  });

  it('wrangler kv utilise la même spécification épinglée que wrangler deploy', () => {
    expect(read('../scripts/deploy-worker.mjs')).toContain("realKv({ binding: 'CACHE', wranglerSpec: WRANGLER, cwd: root })");
  });
});
