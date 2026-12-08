// e2e des parcours clés (concept 8, pyramide de tests) : vrai serveur lastAddon (services/core, Node + SQLite en mémoire
// sur disque temporaire) qui sert le build de production (dist/), piloté dans Chromium headless.
// Parcours : premier compte du serveur → profil → accueil → déconnexion → reconnexion → mauvais mot de passe refusé.
// Aucun réseau externe : seule l'origine du serveur local est autorisée.
//
// Usage : npm run build:ci && npm run e2e:journeys
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const core = join(root, '..', '..', 'services', 'core');
const PORT = 7187;
const base = `http://127.0.0.1:${PORT}`;
const STEP_TIMEOUT_MS = 30_000;

if (!existsSync(join(root, 'dist', 'index.html'))) {
  console.error('dist/index.html absent : lancer `npm run build:ci` avant les parcours e2e.');
  process.exit(2);
}

const failures = [];
let step = 0;
async function check(name, fn) {
  step++;
  try {
    await fn();
    console.log(`OK   ${step}. ${name}`);
  } catch (err) {
    console.log(`FAIL ${step}. ${name} : ${err.message.split('\n')[0]}`);
    failures.push(name);
    throw err;
  }
}

function startServer(dataDir) {
  const tsx = join(core, 'node_modules', '.bin', process.platform === 'win32' ? 'tsx.cmd' : 'tsx');
  const child = spawn(tsx, ['src/server.ts'], {
    cwd: core,
    shell: process.platform === 'win32',
    env: {
      ...process.env,
      NODE_ENV: 'test',
      PORT: String(PORT),
      HOST: '127.0.0.1',
      LASTADDON_DATA_DIR: dataDir,
      LASTADDON_ENV_FILE: join(dataDir, '.env'),
      LASTADDON_UI_DIR: join(root, 'dist'),
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let log = '';
  const ready = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`serveur pas prêt en 60 s :\n${log}`)), 60_000);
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
  return { child, ready };
}

const dataDir = mkdtempSync(join(tmpdir(), 'laststream-e2e-'));
const server = startServer(dataDir);
let browser;
try {
  await server.ready;
  browser = await chromium.launch({ headless: true, ...(process.env.PW_CHROMIUM ? { executablePath: process.env.PW_CHROMIUM } : {}) });
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, serviceWorkers: 'block', locale: 'fr-FR' });
  context.setDefaultTimeout(STEP_TIMEOUT_MS);
  await context.route('**/*', (route) => (new URL(route.request().url()).origin === base ? route.continue() : route.abort()));
  const page = await context.newPage();
  const pageErrors = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));
  const heading = (name) => page.getByRole('heading', { name, exact: true });

  const USER = 'e2e-camille';
  const PASS = 'motdepasse-e2e-123';

  await check("l'écran de connexion s'affiche", async () => {
    await page.goto(`${base}/`, { waitUntil: 'load' });
    await heading('Connexion').waitFor();
  });

  await check('création du premier compte du serveur', async () => {
    await page.getByText('J’ai un lien d’invitation').click();
    await page.getByText('C’est le premier compte de ce serveur').click();
    await page.locator('input[name=username]').fill(USER);
    await page.locator('input[name=password]').fill(PASS);
    await page.getByRole('button', { name: 'Créer mon compte' }).click();
    await heading('Qui regarde ?').waitFor();
  });

  await check('création d’un profil', async () => {
    await page.getByText('Ajouter un profil').click();
    await page.locator('input[name=name]:visible').fill('Camille');
    await page.getByRole('button', { name: 'Créer le profil' }).last().click();
    await page.getByRole('button', { name: /Camille/ }).first().waitFor();
  });

  // Hors réseau, le catalogue (TMDB) est injoignable : l'accueil doit afficher un état d'erreur propre, pas planter.
  await check('ouverture du profil : accueil atteint, catalogue hors ligne géré', async () => {
    await page.getByRole('button', { name: /Camille/ }).first().click();
    await page.getByRole('button', { name: 'Réessayer', exact: true }).waitFor();
  });

  await check('réglages, puis déconnexion', async () => {
    await page.getByRole('button', { name: 'Réglages', exact: true }).click();
    await page.getByText('Profil et compte').first().waitFor();
    await page.getByRole('button', { name: 'Se déconnecter', exact: true }).last().click();
    await heading('Connexion').waitFor();
  });

  await check('mauvais mot de passe refusé', async () => {
    await page.locator('input[name=username]').fill(USER);
    await page.locator('input[name=password]').fill('pas-le-bon-mot-de-passe');
    await page.getByRole('button', { name: 'Se connecter', exact: true }).click();
    await page.getByText('Nom d’utilisateur ou mot de passe incorrect.').waitFor();
    await heading('Connexion').waitFor();
  });

  await check('reconnexion : le profil créé est retrouvé', async () => {
    await page.locator('input[name=password]').fill(PASS);
    await page.getByRole('button', { name: 'Se connecter', exact: true }).click();
    await heading('Qui regarde ?').waitFor();
    await page.getByRole('button', { name: /Camille/ }).first().waitFor();
  });

  await check('aucune erreur JavaScript non interceptée', async () => {
    if (pageErrors.length > 0) throw new Error(pageErrors.join(' | '));
  });
} catch (err) {
  // Échec d'une étape : déjà journalisé par check(). Sinon (serveur, navigateur) : on le journalise ici.
  if (failures.length === 0) {
    console.log(`FAIL démarrage : ${err.message}`);
    failures.push('démarrage');
  }
} finally {
  await browser?.close();
  server.child.kill();
  rmSync(dataDir, { recursive: true, force: true });
}

if (failures.length > 0) {
  console.error(`Parcours e2e en échec : ${failures.join(', ')}`);
  process.exitCode = 1;
} else {
  console.log(`Parcours e2e : ${step} étapes OK.`);
}
