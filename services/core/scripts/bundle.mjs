import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const root = fileURLToPath(new URL('..', import.meta.url));
const outDir = join(root, 'dist-bundle');
mkdirSync(outDir, { recursive: true });

const IMPORT_META_URL_BANNER =
  "const __lastaddonImportMetaUrl = require('node:url').pathToFileURL(require('node:path').join(__dirname, 'bundle', 'entry', 'node', 'lastaddon.js')).href;";

await build({
  entryPoints: [join(root, 'src', 'bundle.ts')],
  outfile: join(outDir, 'lastaddon.cjs'),
  bundle: true,
  platform: 'node',
  target: 'node22',
  format: 'cjs',
  external: ['node:*'],
  banner: { js: IMPORT_META_URL_BANNER },
  define: { 'import.meta.url': '__lastaddonImportMetaUrl' },
  logLevel: 'info',
});
