// Vrai serveur lastAddon (services/core, Node + SQLite sur un dossier temporaire) pour les tests d'intégration et e2e.
// Utilisé par journeys.mjs (parcours dans Chromium) et tests/user.test.ts (API utilisateur depuis le client web).
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const core = join(root, '..', '..', 'services', 'core');

/**
 * Démarre le serveur sur 127.0.0.1:`port` avec un dossier de données neuf. `env` s'ajoute à l'environnement
 * (ex. LASTADDON_UI_DIR, LASTADDON_ALLOW_SIGNUP). Rend l'origine, une promesse résolue quand il est prêt, et `stop()`.
 * @param {number} port
 * @param {Record<string, string>} [env]
 */
export function startCoreServer(port, env = {}) {
  const dataDir = mkdtempSync(join(tmpdir(), 'laststream-core-'));
  const tsx = join(core, 'node_modules', '.bin', process.platform === 'win32' ? 'tsx.cmd' : 'tsx');
  const child = spawn(tsx, ['src/server.ts'], {
    cwd: core,
    shell: process.platform === 'win32',
    env: {
      ...process.env,
      NODE_ENV: 'test',
      PORT: String(port),
      HOST: '127.0.0.1',
      LASTADDON_DATA_DIR: dataDir,
      LASTADDON_ENV_FILE: join(dataDir, '.env'),
      ...env,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let log = '';
  /** @type {Promise<void>} */
  const ready = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`serveur pas prêt en 60 s :\n${log}`)), 60_000);
    /** @param {Buffer | string} chunk */
    const onData = (chunk) => {
      log += chunk;
      if (log.includes('LASTADDON_READY')) {
        clearTimeout(timer);
        resolve();
      }
    };
    child.stdout.on('data', onData);
    child.stderr.on('data', onData);
    child.on('exit', (code) => reject(new Error(`serveur arrêté (code ${code}) :\n${log}`)));
  });
  // Promesse rejetée à l'arrêt volontaire : sans effet une fois `ready` résolue.
  ready.catch(() => {});
  return {
    base: `http://127.0.0.1:${port}`,
    ready,
    stop() {
      child.kill();
      rmSync(dataDir, { recursive: true, force: true });
    },
  };
}
