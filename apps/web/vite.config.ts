import { execSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { defineConfig, type Plugin } from 'vite';
import pkg from './package.json' with { type: 'json' };

const streamingServer = {
  '/_ss': { target: 'http://127.0.0.1:11470', changeOrigin: true, rewrite: (p: string) => p.replace(/^\/_ss/, '') },
};

const demoConfigRelay = {
  '/_edge': {
    target: 'https://app.laststream.app', changeOrigin: true,
    rewrite: (p: string) => p.replace(/^\/_edge/, ''), headers: { origin: 'https://app.laststream.app' },
    bypass: (req: { method?: string; url?: string }) => (req.method === 'POST' && req.url === '/_edge/config/encode' ? undefined : (false as const)),
  },
};

function gitShort(): string {
  try { return execSync('git rev-parse --short HEAD', { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim() || 'nogit'; } catch { return 'nogit'; }
}

const versionFile = (build: string): Plugin => ({
  name: 'laststream-version-json',
  apply: 'build',
  generateBundle() {
    this.emitFile({ type: 'asset', fileName: 'version.json', source: JSON.stringify({ build }) });
  },
});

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
      coverage: { provider: 'v8', reporter: ['lcov', 'text-summary'], include: ['src/**'], exclude: ['src/**/*.test.*'], reportsDirectory: 'coverage' },
    },
  };
});
