import { execSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { defineConfig, type Plugin } from 'vite';
import pkg from './package.json' with { type: 'json' };

// Relais same-origin vers le serveur de streaming Stremio : il n'envoie les en-têtes CORS qu'à strem.io / stremio.com,
// le navigateur refuserait sinon sondage, playlists HLS (audio, sous-titres) et sous-titres depuis cette origine.
const streamingServer = {
  '/_ss': { target: 'http://127.0.0.1:11470', changeOrigin: true, rewrite: (p: string) => p.replace(/^\/_ss/, '') },
};

// Mode démo en développement seulement (pas dans `preview`) : /config/encode refuse l'origine localhost, ce relais lui présente
// celle du serveur. Il ne transmet que POST /_edge/config/encode ; tout le reste répond 404.
const demoConfigRelay = {
  '/_edge': {
    target: 'https://app.laststream.app', changeOrigin: true,
    rewrite: (p: string) => p.replace(/^\/_edge/, ''), headers: { origin: 'https://app.laststream.app' },
    bypass: (req: { method?: string; url?: string }) => (req.method === 'POST' && req.url === '/_edge/config/encode' ? undefined : (false as const)),
  },
};

// Identité du build, calculée une fois : sha git court + horodatage (base 36). 'dev' hors build (serveur de dev, tests).
function gitShort(): string {
  try { return execSync('git rev-parse --short HEAD', { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim() || 'nogit'; } catch { return 'nogit'; }
}

// Écrit version.json ({"build":"<id>"}) à la racine du build : l'interface déployée le compare à son __BUILD_ID__ embarqué.
const versionFile = (build: string): Plugin => ({
  name: 'laststream-version-json',
  apply: 'build',
  generateBundle() {
    this.emitFile({ type: 'asset', fileName: 'version.json', source: JSON.stringify({ build }) });
  },
});

// AVPlayer (libmedia, LAST-1755) charge ses démultiplexeurs et décodeurs JS en morceaux webpack (« 749.avplayer.js »…) à côté de
// son propre fichier (import.meta.url) : Vite ne les voit pas, ils sont copiés tels quels dans assets/. Sans eux, le secours
// AVPlayer échoue à l'ouverture (« Loading chunk 749 failed », trouvé à la recette). Chargés seulement quand AVPlayer sert.
const libmediaChunks = (): Plugin => ({
  name: 'laststream-libmedia-chunks',
  apply: 'build',
  generateBundle() {
    let dir: string;
    try { dir = join(dirname(createRequire(import.meta.url).resolve('@libmedia/avplayer')), '..', 'esm'); } catch { return; }
    for (const f of readdirSync(dir)) {
      if (/^\d+\.avplayer\.js$/.test(f)) this.emitFile({ type: 'asset', fileName: 'assets/' + f, source: readFileSync(join(dir, f)) });
    }
  },
});

export default defineConfig(({ command }) => {
  const build = command === 'build' ? `${gitShort()}-${Date.now().toString(36)}` : 'dev';
  return {
    server: { host: '0.0.0.0', port: 8080, strictPort: true, proxy: { ...streamingServer, ...demoConfigRelay } },
    preview: { host: '0.0.0.0', port: 8080, strictPort: true, proxy: streamingServer },
    // manifest : dist/.vite/manifest.json, lu par scripts/startup-budget.mjs (budget des chunks chargés au démarrage).
    build: { target: 'es2022', sourcemap: false, chunkSizeWarningLimit: 700, manifest: true },
    define: { __APP_VERSION__: JSON.stringify(pkg.version), __BUILD_ID__: JSON.stringify(build) },
    plugins: [versionFile(build), libmediaChunks()],
    test: {
      environment: 'jsdom',
      setupFiles: ['tests/setup-network.ts'],
      testTimeout: 120000,
      hookTimeout: 120000,
      include: ['tests/**/*.test.ts', 'src/relay/*.test.ts', 'src/relay/mesh/*.test.ts', 'src/relay/player/**/*.test.ts'],
      exclude: ['**/node_modules/**', '**/dist/**'],
      // --coverage (CI) : lcov lu par scripts/arch/diff-coverage.mjs (90 % des lignes modifiées par une PR).
      coverage: { provider: 'v8', reporter: ['lcov', 'text-summary'], include: ['src/**'], exclude: ['src/**/*.test.*'], reportsDirectory: 'coverage' },
    },
  };
});
