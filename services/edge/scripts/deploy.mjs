import { hostname } from 'node:os';
import { fileURLToPath } from 'node:url';
import { realGit, realKv, realWrangler, runDeploy } from './lib/deploy-guard.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const args = process.argv.slice(2);
const WRANGLER = 'wrangler@4.151.1';

const kv = realKv({ binding: 'LASTSTREAM_ROUTE', wranglerSpec: WRANGLER, cwd: root });
let code;
try {
  code = await runDeploy(
    { name: 'laststream-edge', branch: 'main', lockKey: 'deploy-lock:laststream-edge', tagPrefix: 'edge-' },
    { dryRun: args.includes('--dry-run'), forceUnlock: args.includes('--force-unlock') },
    {
      git: realGit,
      cwd: root,
      kv,
      owner: { host: hostname(), pid: process.pid },
      proc: process,
      log: (line) => console.log(line),
      error: (line) => console.error(line),
      deploy: ({ tag, sha }) => realWrangler(WRANGLER, ['deploy', '--tag', tag.slice('edge-'.length), '--message', `${tag} ${sha}`], root, { inherit: true }).status ?? 1,
    },
  );
} finally {
  kv.cleanup();
}
process.exit(code);
