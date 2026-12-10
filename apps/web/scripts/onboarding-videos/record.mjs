// Vidéos des « Premiers pas » (ui/onboarding.ts) : de vrais enregistrements de l'app, avec un curseur visible, pour
// montrer chaque étape (ajouter un membre du foyer, ajouter une source, lancer un film), en français et en anglais.
//
// L'app (build de production, dist/) est servie par un vrai serveur Laststream lancé ici (services/core, base SQLite
// jetable) : comptes, profils et configuration sont réels. Seuls le catalogue (/lt/), les polices, les jaquettes et le
// serveur Jellyfin de la démonstration sont factices (scripts/visual/network.mjs). L'étape « film » est filmée en mode
// démo (lecture d'un film libre) : un clip coloré généré par ffmpeg y tient lieu de film.
//
// Usage : npm run build:ci && node scripts/onboarding-videos/record.mjs [--only membres,sources,film] [--lang fr,en]
// Sortie : public/onboarding/<langue>/<étape>.mp4 (H.264, sans son) et .jpg (image d'attente).
// Il faut ffmpeg (libx264) ; localement, VISUAL_CHROMIUM=/opt/pw-browsers/chromium si la version de Playwright diffère.
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, renameSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { chromium } from 'playwright';
import { installNetwork } from '../visual/network.mjs';
import { CURSOR_SCRIPT, jellyfinMock, makeFilmClip, subtitleMock } from './props.mjs';

const ROOT = resolve(import.meta.dirname, '..', '..');
const CORE = resolve(ROOT, '..', '..', 'services', 'core');
const OUT = join(ROOT, 'public', 'onboarding');
const PORT = 7071;
const BASE = `http://127.0.0.1:${PORT}`;
const SIZE = { width: 1280, height: 720 };
const PASSWORD = 'premiers-pas-2026';

const args = process.argv.slice(2);
const opt = (name, def) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1].split(',') : def; };
const ONLY = opt('--only', ['membres', 'sources', 'film']);
const LANGS = opt('--lang', ['fr', 'en']);

if (!existsSync(join(ROOT, 'dist', 'index.html'))) {
  console.error('dist/index.html absent : lancer `npm run build:ci` avant.');
  process.exit(2);
}

// ---------- Serveur Laststream jetable ----------
const work = mkdtempSync(join(tmpdir(), 'ls-onb-'));
function startCore() {
  const child = spawn(join(CORE, 'node_modules', '.bin', 'tsx'), ['src/server.ts'], {
    cwd: CORE,
    env: { ...process.env, PORT: String(PORT), LASTADDON_DATA_DIR: join(work, 'data'), LASTADDON_UI_DIR: join(ROOT, 'dist'), LASTADDON_SECRET: 'premiers-pas-video-0123456789abcdef', LASTADDON_ALLOW_SIGNUP: '1', POSTHOG_KEY: '' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  return new Promise((ok, ko) => {
    const timer = setTimeout(() => ko(new Error('serveur muet')), 60_000);
    child.stdout.on('data', (d) => { if (String(d).includes('LASTADDON_READY')) { clearTimeout(timer); ok(child); } });
    child.stderr.on('data', (d) => { if (/Error/.test(String(d))) process.stderr.write(d); });
  });
}

const core = await startCore();
const exe = process.env.VISUAL_CHROMIUM;
const browser = await chromium.launch({ headless: true, ...(exe ? { executablePath: exe } : {}) });
const film = makeFilmClip(work);

// ---------- Outils de tournage ----------
const pause = (page, ms) => page.waitForTimeout(ms);

/** Déplace le curseur visible jusqu'au centre de l'élément, en douceur, puis clique. */
async function clickOn(page, selector, { wait = 600, click = true } = {}) {
  const loc = page.locator(selector).first();
  await loc.waitFor({ state: 'visible', timeout: 15_000 });
  // Au centre de l'écran (pas sous une barre collée en bas), en défilant doucement s'il le faut.
  const moved = await loc.evaluate((el) => {
    const r = el.getBoundingClientRect();
    if (r.top > 90 && r.bottom < innerHeight - 140) return false;
    el.scrollIntoView({ block: 'center', behavior: 'smooth' });
    return true;
  });
  if (moved) await pause(page, 900);
  const box = await loc.boundingBox();
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  await page.mouse.move(x, y, { steps: 28 });
  await pause(page, 250);
  if (click) await page.mouse.click(x, y);
  await pause(page, wait);
}

/** Tape lentement, comme une personne. */
async function typeIn(page, selector, text) {
  await clickOn(page, selector, { wait: 200 });
  await page.keyboard.type(text, { delay: 85 });
  await pause(page, 300);
}

async function newContext(lang, { record = null, storageState } = {}) {
  const context = await browser.newContext({
    viewport: SIZE, deviceScaleFactor: 1, locale: lang === 'fr' ? 'fr-FR' : 'en-US', timezoneId: 'Europe/Paris', colorScheme: 'dark',
    serviceWorkers: 'block', ...(storageState ? { storageState } : {}), ...(record ? { recordVideo: { dir: record, size: SIZE } } : {}),
  });
  await context.addInitScript(CURSOR_SCRIPT);
  const subs = subtitleMock(lang);
  await installNetwork(context, { base: BASE, clip: film, serverLt: true, extra: (route, url) => jellyfinMock(route, url) || subs(route, url) });
  return context;
}

/** Compte neuf, profil principal « Alex », langue de l'interface, guide des premiers pas déjà vu : état de départ des vidéos. */
async function prepareAccount(lang, username) {
  const context = await newContext(lang);
  const page = await context.newPage();
  await page.goto(BASE + '/');
  const res = await page.evaluate(async ({ username, password }) => {
    const post = (path, body, token) => fetch(path, { method: 'POST', headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) }, body: JSON.stringify(body) }).then((r) => r.json());
    const reg = await post('/user/register', { username, password });
    const login = await post('/user/login', { username, password });
    const profile = await post('/user/profiles', { name: 'Alex', avatarColor: '#ff5a36' }, login.token);
    return { login, profile, accountId: reg.account.id };
  }, { username, password: PASSWORD });
  await page.evaluate(({ res, username, lang }) => {
    localStorage.setItem('laststream.session', JSON.stringify({ token: res.login.token, expiresAt: res.login.expiresAt, username, profileId: res.profile.id, profileTokens: {} }));
    localStorage.setItem('laststream.uilang', lang);
    localStorage.setItem('laststream.onboarding.' + res.accountId, JSON.stringify({ welcomed: true, dismissed: true }));
  }, { res, username, lang });
  const state = await context.storageState();
  await context.close();
  return state;
}

/** Enregistre `scene` dans une vidéo, puis la coupe (début sans contenu) et l'encode en H.264 dans public/onboarding/. */
async function shoot(name, lang, storageState, scene) {
  const dir = mkdtempSync(join(work, 'rec-'));
  const context = await newContext(lang, { record: dir, storageState });
  const page = await context.newPage();
  if (process.env.ONB_DEBUG) {
    page.on('response', (r) => { if (r.status() >= 400) console.log('HTTP', r.status(), r.url()); });
    page.on('requestfailed', (r) => console.log('ÉCHEC', r.url(), r.failure()?.errorText));
    page.on('console', (m) => { if (m.type() === 'error') console.log('console', m.text().slice(0, 200)); });
  }
  const t0 = Date.now();
  const start = await scene(page).catch(async (err) => {
    await page.screenshot({ path: join(work, '..', `echec-${lang}-${name}.png`) }).catch(() => {});
    throw err;
  });
  const cut = Math.max(0, (start - t0) / 1000);
  await pause(page, 1200);
  await context.close();
  const raw = join(dir, readdirSync(dir).find((f) => f.endsWith('.webm')));
  mkdirSync(join(OUT, lang), { recursive: true });
  const mp4 = join(OUT, lang, name + '.mp4');
  const tmp = mp4 + '.tmp.mp4';
  const enc = spawnSync('ffmpeg', ['-y', '-loglevel', 'error', '-ss', cut.toFixed(2), '-i', raw, '-an', '-c:v', 'libx264', '-preset', 'slow', '-crf', '28',
    '-pix_fmt', 'yuv420p', '-r', '25', '-movflags', '+faststart', tmp], { encoding: 'utf8' });
  if (enc.status !== 0) throw new Error('ffmpeg : ' + enc.stderr);
  renameSync(tmp, mp4);
  spawnSync('ffmpeg', ['-y', '-loglevel', 'error', '-ss', '0.5', '-i', mp4, '-frames:v', '1', '-q:v', '6', join(OUT, lang, name + '.jpg')]);
  console.log(`OK ${lang}/${name}.mp4`);
}

// ---------- Scènes ----------
const T = {
  fr: { lea: 'Léa', jfUser: 'alex' },
  en: { lea: 'Leah', jfUser: 'alex' },
};

/** Ajouter un membre du foyer : menu du profil → Changer de profil → Ajouter un profil → prénom → Enregistrer. */
async function sceneMembres(page, lang) {
  await page.goto(BASE + '/#/');
  await page.locator('#main .hero, #main [data-tile]').first().waitFor({ state: 'visible', timeout: 30_000 });
  await pause(page, 600);
  const start = Date.now();
  await page.mouse.move(640, 360);
  await pause(page, 500);
  await clickOn(page, '.topbar [data-drop-btn] >> nth=-1');
  await clickOn(page, '[data-nav-switch]', { wait: 1200 });
  await clickOn(page, '[data-pf-add]', { wait: 1000 });
  await typeIn(page, '#pfe-name', T[lang].lea);
  await clickOn(page, '[data-pfe-save]', { wait: 2000 });
  return start;
}

/** Ajouter une source : Réglages → Sources → Ajouter une source → Jellyfin → adresse, identifiant → Se connecter. */
async function sceneSources(page, lang) {
  await page.goto(BASE + '/#/');
  await page.locator('#main .hero, #main [data-tile]').first().waitFor({ state: 'visible', timeout: 30_000 });
  await pause(page, 600);
  const start = Date.now();
  await page.mouse.move(640, 360);
  await clickOn(page, '.topbar [data-drop-btn] >> nth=-1');
  await clickOn(page, '.topbar a[href="#/settings"]', { wait: 1400 });
  await clickOn(page, '[data-set-cat="sources"]', { wait: 1200 });
  await clickOn(page, '[data-src-add]', { wait: 1000 });
  await clickOn(page, '[data-ms-add="jellyfin"]', { wait: 900 });
  await typeIn(page, '[data-ms-form="jellyfin"] [data-ms-url]', 'http://jellyfin.maison:8096');
  await typeIn(page, '[data-ms-form="jellyfin"] [data-ms-user]', T[lang].jfUser);
  await typeIn(page, '[data-ms-form="jellyfin"] [data-ms-pass]', 'motdepasse');
  await clickOn(page, '[data-ms-form="jellyfin"] [data-ms-login]', { wait: 1500 });
  // Le serveur ajouté apparaît en tête de « Mes sources » : on y revient pour le montrer.
  await clickOn(page, '.src-card-media', { click: false, wait: 2500 });
  if (process.env.ONB_DEBUG) await page.screenshot({ path: join(work, '..', `fin-${lang}-sources.png`) });
  return start;
}

/** Lancer un film : une affiche des classiques libres → Lecture → le film démarre. Mode démo (lecture d'un film libre). */
async function sceneFilm(page, lang) {
  await page.goto(BASE + `/?demo=1&clean=1&whoauto=0&profile=alex&lang=${lang}#/`);
  await page.locator('#main [data-tile]').first().waitFor({ state: 'visible', timeout: 30_000 });
  await pause(page, 800);
  const start = Date.now();
  await page.mouse.move(640, 300);
  // Une affiche (film libre de la démo), sa fiche, puis « Lecture ».
  await clickOn(page, '#main [data-tile="movie:133701"]', { wait: 1800 });
  if (await page.locator('#detail [data-play]').first().isVisible().catch(() => false)) await clickOn(page, '#detail [data-play]', { wait: 3500 });
  await page.mouse.move(700, 500, { steps: 20 });
  await pause(page, 2500);
  if (process.env.ONB_DEBUG) await page.screenshot({ path: join(work, '..', `fin-${lang}-film.png`) });
  return start;
}

const SCENES = { membres: sceneMembres, sources: sceneSources, film: sceneFilm };

try {
  for (const lang of LANGS) {
    for (const name of ONLY) {
      const state = await prepareAccount(lang, `${name}-${lang}-${Date.now().toString(36)}`);
      await shoot(name, lang, state, (page) => SCENES[name](page, lang));
    }
  }
} finally {
  await browser.close();
  core.kill();
  rmSync(work, { recursive: true, force: true });
}
