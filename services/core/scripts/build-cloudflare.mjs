import { execSync } from 'node:child_process';
import { cpSync, existsSync, readdirSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const repoRoot = resolve(root, '..', '..');
const web = resolve(repoRoot, 'apps', 'web');
const target = join(root, 'worker-ui');

const run = (command, cwd) => {
  console.log(`> ${command} (${cwd})`);
  execSync(command, { cwd, stdio: 'inherit' });
};

run('bun install --frozen-lockfile --ignore-scripts', repoRoot);
run('bun run build:ci', web);
const dist = join(web, 'dist');
if (!existsSync(join(dist, 'index.html'))) {
  console.error(`Build de l'interface sans index.html : ${dist}`);
  process.exit(1);
}
rmSync(target, { recursive: true, force: true });
cpSync(dist, target, { recursive: true });
console.log(`Interface copiée dans worker-ui/ (${readdirSync(target).length} entrées).`);
