import { cpSync, existsSync, mkdirSync, readdirSync, rmSync, statSync } from 'node:fs';
import { hostname } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { realGit, realKv, realWrangler, runDeploy } from './lib/deploy-guard.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const target = join(root, 'worker-ui');
const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const option = (name) => {
  const at = args.indexOf(name);
  return at === -1 ? undefined : args[at + 1];
};

const candidates = [
  option('--ui'),
  process.env.LASTADDON_UI_SOURCE,
  resolve(root, '..', '..', 'apps', 'web', 'dist'),
].filter((path) => path !== undefined && path !== '');
const source = candidates.find((path) => existsSync(join(path, 'index.html')));
if (source === undefined) {
  console.error('Build de l\'interface introuvable (index.html) : passez --ui <dossier> ou définissez LASTADDON_UI_SOURCE.');
  process.exit(1);
}

const WRANGLER = 'wrangler@4.151.1';
const files = (dir) => readdirSync(dir).flatMap((name) => (statSync(join(dir, name)).isDirectory() ? files(join(dir, name)) : [name]));

const uiRepo = realGit(['rev-parse', '--show-toplevel'], resolve(source, '..')).stdout.trim() || resolve(source, '..');

const kv = realKv({ binding: 'CACHE', wranglerSpec: WRANGLER, cwd: root });
let code;
try {
  code = await runDeploy(
    { name: 'lastaddon', branch: 'main', lockKey: 'deploy-lock:lastaddon-core', tagPrefix: 'core-' },
    { dryRun: flag('--dry-run'), forceUnlock: flag('--force-unlock') },
    {
      git: realGit,
      cwd: root,
      kv,
      uiRepo,
      owner: { host: hostname(), pid: process.pid },
      proc: process,
      log: (line) => console.log(line),
      error: (line) => console.error(line),
      deploy: ({ tag, sha, uiSha }) => {
        rmSync(target, { recursive: true, force: true });
        mkdirSync(target, { recursive: true });
        cpSync(source, target, { recursive: true });
        console.log(`Interface copiée : ${files(target).length} fichiers depuis ${source}`);
        const message = `${tag} ${sha}${uiSha === undefined ? '' : ` ui:${uiSha}`}`;
        const version = tag.slice('core-'.length);
        return realWrangler(WRANGLER, ['deploy', '--tag', version, '--message', message, '--var', `LASTADDON_RELEASE:${version}`], root, { inherit: true }).status ?? 1;
      },
    },
  );
} finally {
  kv.cleanup();
}
process.exit(code);
