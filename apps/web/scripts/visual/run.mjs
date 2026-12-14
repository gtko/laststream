// Tests visuels bloquants : le build de production (dist/) ouvert en mode démo (`?demo=1&clean=1`) dans Chromium headless,
// catalogue factice, réseau coupé. Pour chaque écran de screens.mjs et chaque format (bureau, mobile, TV) :
//  1. aucune erreur JavaScript ni console.error, aucune feuille CSS ou script de l'app en échec ;
//  2. aucune feuille de style vide, aucune classe sans règle CSS (bloc « sans style »), pas de débordement horizontal ;
//  3. axe-core (WCAG 2 A/AA, contraste compris) : aucune violation grave ou critique nouvelle ;
//  4. capture comparée pixel à pixel à la référence tests/visual/<format>/<écran>.png (seuil MAX_DIFF_RATIO).
// Les exceptions existantes (classes purement fonctionnelles, violations d'accessibilité déjà là) sont gelées dans
// scripts/arch/baselines.json et ne peuvent que rétrécir (ratchet-shrink-only.mjs).
//
// Usage : npm run build:ci && npm run visual
//   --only <écran>[,<écran>]   seulement ces écrans
//   --update                   réécrit les références (à faire en CI, voir scripts/visual/accept.mjs)
//   --update-baselines         réécrit les exceptions gelées (pour en RETIRER après correction)
//   --self-test                autotest : les feuilles CSS de l'app chargées à la demande sont refusées, et le run doit
//                              signaler des blocs sans style ou des textes collés (sinon le détecteur ne sert à rien)
// Sortie : visual-out/ (captures, différences, rapport.md, index.html), publiée en artefact par la CI.
import { createRequire } from 'node:module';
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { chromium } from 'playwright';
import pixelmatch from 'pixelmatch';
import { PNG } from 'pngjs';
import { preview } from 'vite';
import { installNetwork, makeDemoClip } from './network.mjs';
import { brokenStylesheets, focusRingIssues, horizontalOverflow, layoutIssues, settle, unstyledClasses } from './page-checks.mjs';
import { SCREENS, VIEWPORTS, expectedShots } from './screens.mjs';

const ROOT = resolve(import.meta.dirname, '..', '..');
const REPO = resolve(ROOT, '..', '..');
const REFS = join(ROOT, 'tests', 'visual');
const OUT = join(ROOT, 'visual-out');
const BASELINES = join(REPO, 'scripts', 'arch', 'baselines.json');
/** Part maximale de pixels différents (0,2 %) : un bloc sans style ou décalé dépasse largement, l'anticrénelage non. */
const MAX_DIFF_RATIO = 0.002;
/** Date figée : les rangées datées (sorties, calendrier, heure de fin) restent identiques d'un run à l'autre. */
const FIXED_TIME = new Date('2026-06-15T18:30:00+02:00');
const READY_TIMEOUT_MS = 30_000;
const require = createRequire(import.meta.url);
const AXE_SOURCE = readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8');

const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const opt = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : null; };
const UPDATE = flag('--update');
const UPDATE_BASELINES = flag('--update-baselines');
const SELF_TEST = flag('--self-test');
/** Autotest : feuilles des Réglages refusées, comme la panne de production du 2026-12-08 (PR #217). */
const BREAK_CSS = SELF_TEST ? /^\/assets\/settings-[\w-]+\.css$/ : null;
const ONLY = new Set((opt('--only') ?? '').split(',').filter(Boolean));

if (!existsSync(join(ROOT, 'dist', 'index.html'))) {
  console.error('dist/index.html absent : lancer `npm run build:ci` avant les tests visuels.');
  process.exit(2);
}

// ---------- Exceptions gelées ----------
const baselines = JSON.parse(readFileSync(BASELINES, 'utf8'));
const KEY_CLASSES = 'visual-unstyled-classes';
const KEY_A11Y = 'visual-a11y-violations';
const KEY_LAYOUT = 'visual-layout-issues';
const KEY_TOUCH = 'visual-focus-touch';
const frozenClasses = new Set(baselines[KEY_CLASSES] ?? []);
const frozenA11y = new Set(baselines[KEY_A11Y] ?? []);
const frozenLayout = new Set(baselines[KEY_LAYOUT] ?? []);
const frozenTouch = new Set(baselines[KEY_TOUCH] ?? []);
const seenLayout = new Set();
const seenTouch = new Set();
const seenClasses = new Set();
const seenA11y = new Set();

// ---------- Préparation ----------
rmSync(OUT, { recursive: true, force: true });
for (const d of ['actual', 'diff', 'reference']) mkdirSync(join(OUT, d), { recursive: true });
const clip = makeDemoClip(OUT);

const server = await preview({ configFile: false, root: ROOT, logLevel: 'warn', preview: { host: '127.0.0.1', port: 4180, strictPort: false } });
const base = server.resolvedUrls.local[0].replace(/\/$/, '');
const exe = process.env.VISUAL_CHROMIUM;
const browser = await chromium.launch({ headless: true, ...(exe ? { executablePath: exe } : {}) });

/** Rend les captures stables : animations et transitions coupées, curseur de saisie masqué, hasard reproductible. */
const STABLE_CSS = '*,*::before,*::after{animation-duration:0s!important;animation-delay:0s!important;transition:none!important;caret-color:transparent!important;scroll-behavior:auto!important}';
function seededRandom() {
  let s = 0x2f6b3c1d;
  Math.random = () => {
    s ^= s << 13; s ^= s >>> 17; s ^= s << 5;
    return ((s >>> 0) % 1_000_000) / 1_000_000;
  };
}

const results = [];
const blockedHosts = new Set();

async function runStep(page, step) {
  if (step.click) {
    const loc = page.locator(step.click).first();
    if (step.optional && !(await loc.isVisible().catch(() => false))) return;
    await loc.click({ timeout: 10_000 });
  }
  if (step.expandAll) {
    // Cartes repliables des Réglages (« Importer depuis une autre app », « Plus de réglages »…) : ouvertes pour capturer leur contenu.
    const toggles = page.locator(`${step.expandAll} :is(.si-toggle, .set-more-b)[aria-expanded="false"]`);
    for (let i = await toggles.count(); i > 0; i--) await toggles.first().click({ timeout: 5_000 }).catch(() => {});
  }
  if (step.hash) await page.evaluate((h) => { location.hash = h; }, step.hash);
  if (step.wait) await page.locator(step.wait).first().waitFor({ state: 'visible', timeout: READY_TIMEOUT_MS });
  if (step.key) await page.keyboard.press(step.key);
  await page.waitForTimeout(300);
}

async function axeViolations(page, scope) {
  await page.addScriptTag({ content: AXE_SOURCE });
  return page.evaluate(async (sel) => {
    const ctx = document.querySelector(sel) ? sel : document;
    const r = await window.axe.run(ctx, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] }, resultTypes: ['violations'] });
    return r.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => ({ id: v.id, impact: v.impact, help: v.help, nodes: v.nodes.length, target: v.nodes[0]?.target?.join(' ') ?? '' }));
  }, scope);
}

function compare(file, actualPath) {
  const refPath = join(REFS, file);
  if (!existsSync(refPath)) return { status: 'absente', ratio: 1 };
  const ref = PNG.sync.read(readFileSync(refPath));
  const act = PNG.sync.read(readFileSync(actualPath));
  copyFileSync(refPath, join(OUT, 'reference', file.replace('/', '__')));
  if (ref.width !== act.width || ref.height !== act.height) return { status: 'taille', ratio: 1, detail: `${ref.width}x${ref.height} → ${act.width}x${act.height}` };
  const diff = new PNG({ width: ref.width, height: ref.height });
  const n = pixelmatch(ref.data, act.data, diff.data, ref.width, ref.height, { threshold: 0.1, includeAA: false });
  const ratio = n / (ref.width * ref.height);
  if (n > 0) writeFileSync(join(OUT, 'diff', file.replace('/', '__')), PNG.sync.write(diff));
  return { status: ratio > MAX_DIFF_RATIO ? 'différente' : 'ok', ratio };
}

async function capture(context, screen, viewport) {
  const file = `${viewport}/${screen.id}.png`;
  const r = { file, screen: screen.id, viewport, problems: [] };
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(`erreur JS : ${e.message.split('\n')[0]}`));
  page.on('console', (m) => {
    if (m.type() !== 'error') return;
    const text = m.text();
    // Les ressources coupées volontairement (réseau factice) sont contrôlées plus bas, origine par origine.
    if (/^Failed to load resource/.test(text)) return;
    errors.push(`console.error : ${text.slice(0, 300)}`);
  });
  page.on('requestfailed', (req) => {
    if (req.url().startsWith(base)) errors.push(`requête de l'app en échec : ${req.url().replace(base, '')} (${req.failure()?.errorText})`);
  });
  page.on('response', (res) => {
    const u = res.url();
    if (u.startsWith(base) && res.status() >= 400 && /\.(css|js|mjs|woff2?|svg|png|webp|json)(\?|$)/.test(u)) errors.push(`fichier de l'app en ${res.status()} : ${u.replace(base, '')}`);
  });
  try {
    await page.clock.setFixedTime(FIXED_TIME);
    if (screen.storage) {
      // En démo, localStorage est remplacé par un stockage en mémoire (src/demoBoot.ts) : les entrées sont posées dans ce
      // stockage au moment où l'app l'installe (et dans le vrai, au cas où la démo ne démarre pas).
      await page.addInitScript((entries) => {
        const fill = (st) => { for (const [k, v] of Object.entries(entries)) st.setItem(k, v); };
        try { fill(localStorage); } catch { /* stockage indisponible */ }
        const define = Object.defineProperty;
        Object.defineProperty = function (obj, key, desc) {
          const out = define.call(this, obj, key, desc);
          if (obj === globalThis && key === 'localStorage' && desc && desc.value && typeof desc.value.setItem === 'function') fill(desc.value);
          return out;
        };
      }, screen.storage);
    }
    await page.goto(`${base}/?demo=1&clean=1&whoauto=0&profile=${screen.profile ?? 'alex'}${screen.hash}`, { waitUntil: 'domcontentloaded' });
    await page.locator(screen.ready).first().waitFor({ state: 'attached', timeout: READY_TIMEOUT_MS });
    await page.waitForLoadState('networkidle', { timeout: 10_000 }).catch(() => {});
    await page.addStyleTag({ content: STABLE_CSS });
    for (const step of screen.steps ?? []) await runStep(page, step);
    await page.waitForLoadState('networkidle', { timeout: 10_000 }).catch(() => {});
    await page.evaluate(settle);

    const scope = screen.shot ?? 'body';
    const sheets = await page.evaluate(brokenStylesheets);
    for (const s of sheets) r.problems.push(`feuille de style vide ou non chargée : ${s}`);
    const classes = await page.evaluate(unstyledClasses, scope);
    for (const c of classes) {
      seenClasses.add(c);
      if (!frozenClasses.has(c)) r.problems.push(`classe sans aucune règle CSS (bloc sans style ?) : .${c}`);
    }
    const overflow = await page.evaluate(horizontalOverflow);
    if (overflow) r.problems.push(`débordement horizontal de ${overflow.over} px${overflow.worst ? ` (<${overflow.worst.tag} class="${overflow.worst.cls}">)` : ''}`);
    for (const issue of await page.evaluate(layoutIssues, scope)) {
      const key = `${viewport}/${screen.id}: ${issue}`;
      seenLayout.add(key);
      if (!frozenLayout.has(key)) r.problems.push(`mise en page, ${issue}`);
    }
    for (const v of await axeViolations(page, scope)) {
      const key = `${viewport}/${screen.id}: ${v.id}`;
      seenA11y.add(key);
      if (!frozenA11y.has(key)) r.problems.push(`accessibilité (${v.impact}) ${v.id} : ${v.help}, ${v.nodes} élément(s), ex. ${v.target}`);
    }

    const actual = join(OUT, 'actual', file.replace('/', '__'));
    const mask = [page.locator('video'), page.locator('iframe')];
    if (screen.shot) await page.locator(screen.shot).first().screenshot({ path: actual, mask, animations: 'disabled' });
    else await page.screenshot({ path: actual, mask, animations: 'disabled' });
    if (UPDATE) {
      mkdirSync(dirname(join(REFS, file)), { recursive: true });
      copyFileSync(actual, join(REFS, file));
      r.compare = { status: 'mise à jour', ratio: 0 };
    } else {
      r.compare = compare(file, actual);
      if (r.compare.status === 'absente') r.problems.push(`capture de référence absente : tests/visual/${file}`);
      else if (r.compare.status === 'taille') r.problems.push(`taille de la capture changée : ${r.compare.detail}`);
      else if (r.compare.status === 'différente') r.problems.push(`capture différente de la référence : ${(r.compare.ratio * 100).toFixed(2)} % des pixels (max ${(MAX_DIFF_RATIO * 100).toFixed(1)} %)`);
    }
    // Après la capture (le focus change l'écran) : chaque élément focalisable reçoit le focus au clavier. Anneau rogné :
    // aucune exception, la PR est bloquée. Focus collé à un voisin : cas existants gelés (visual-focus-touch), à résorber.
    await page.keyboard.press('Tab');
    for (const issue of await page.evaluate(focusRingIssues, { scope })) {
      if (!issue.startsWith('focus collé')) { r.problems.push(issue); continue; }
      const key = `${viewport}/${screen.id}: ${issue.replace(/ \([^)]*\)$/, '')}`;
      seenTouch.add(key);
      if (!frozenTouch.has(key)) r.problems.push(issue);
    }
  } catch (err) {
    r.problems.push(`écran non affiché : ${err.message.split('\n')[0]}`);
    await page.screenshot({ path: join(OUT, 'actual', file.replace('/', '__')) }).catch(() => {});
  } finally {
    r.problems.unshift(...errors);
    await page.close();
  }
  // Autotest : la panne est provoquée exprès ; « PANNE VUE » évite de lire ces 100 % comme une vraie régression.
  const ko = SELF_TEST ? 'PANNE VUE (autotest, attendu)' : 'ÉCHEC';
  console.log(`${r.problems.length ? ko : 'OK   '} ${file}${r.compare ? ` (${(r.compare.ratio * 100).toFixed(2)} %)` : ''}`);
  for (const p of r.problems) console.log(`      ${p}`);
  return r;
}

try {
  const shots = expectedShots().filter((s) => ONLY.size === 0 || ONLY.has(s.screen.id));
  // Un contexte par format, en parallèle (trois fois plus rapide) ; les captures d'un format restent dans l'ordre.
  const perViewport = await Promise.all(Object.entries(VIEWPORTS).map(async ([name, device]) => {
    const mine = shots.filter((s) => s.viewport === name);
    if (mine.length === 0) return [];
    const context = await browser.newContext({
      ...device, deviceScaleFactor: 1, locale: 'fr-FR', timezoneId: 'Europe/Paris', colorScheme: 'dark',
      reducedMotion: 'reduce', serviceWorkers: 'block',
    });
    await context.addInitScript(seededRandom);
    const blocked = await installNetwork(context, { base, clip, breakCss: BREAK_CSS });
    const done = [];
    for (const s of mine) done.push(await capture(context, s.screen, name));
    for (const h of blocked) blockedHosts.add(h);
    await context.close();
    return done;
  }));
  results.push(...perViewport.flat());
} finally {
  await browser.close();
  await server.close();
}

// ---------- Exceptions gelées : exactes, comme les autres cliquets ----------
const full = ONLY.size === 0;
const global = [];
if (full && UPDATE_BASELINES && !SELF_TEST) {
  const all = JSON.parse(readFileSync(BASELINES, 'utf8'));
  all[KEY_CLASSES] = [...seenClasses].sort();
  all[KEY_A11Y] = [...seenA11y].sort();
  all[KEY_LAYOUT] = [...seenLayout].sort();
  all[KEY_TOUCH] = [...seenTouch].sort();
  const sorted = Object.fromEntries(Object.keys(all).sort().map((k) => [k, all[k]]));
  writeFileSync(BASELINES, `${JSON.stringify(sorted, null, 2)}\n`);
  console.log(`exceptions réécrites dans scripts/arch/baselines.json (${seenClasses.size} classes, ${seenA11y.size} violations, ${seenLayout.size} défauts de mise en page)`);
} else if (full && !SELF_TEST) {
  for (const c of frozenClasses) if (!seenClasses.has(c)) global.push(`classe « ${c} » gelée mais plus rencontrée : la retirer de ${KEY_CLASSES} (scripts/arch/baselines.json)`);
  for (const a of frozenA11y) if (!seenA11y.has(a)) global.push(`violation « ${a} » corrigée : la retirer de ${KEY_A11Y} (scripts/arch/baselines.json)`);
  for (const l of frozenLayout) if (!seenLayout.has(l)) global.push(`défaut « ${l} » corrigé : le retirer de ${KEY_LAYOUT} (scripts/arch/baselines.json)`);
  for (const l of frozenTouch) if (!seenTouch.has(l)) global.push(`focus collé « ${l} » corrigé : le retirer de ${KEY_TOUCH} (scripts/arch/baselines.json)`);
}

// ---------- Rapport ----------
const failed = results.filter((r) => r.problems.length > 0);
const lines = [
  `## Tests visuels : ${results.length - failed.length}/${results.length} captures conformes`,
  '',
  failed.length || global.length ? '| Capture | Problème |\n|---|---|' : 'Aucune régression visuelle détectée.',
  ...failed.flatMap((r) => r.problems.map((p) => `| \`${r.file}\` | ${p.replaceAll('|', '\\|')} |`)),
  ...global.map((p) => `| (exceptions) | ${p} |`),
  '',
  blockedHosts.size ? `Hôtes coupés par le réseau factice : ${[...blockedHosts].sort().join(', ')}` : '',
  '',
  'Captures, références et différences : artefact « captures-visuelles » du run (index.html).',
];
writeFileSync(join(OUT, 'rapport.md'), lines.join('\n'));
writeFileSync(join(OUT, 'results.json'), JSON.stringify(results, null, 2));
// Exceptions vues pendant ce run : accept.mjs les reporte dans baselines.json avec les références prises en CI.
if (full && !SELF_TEST) {
  writeFileSync(join(OUT, 'exceptions-vues.json'), `${JSON.stringify({ [KEY_A11Y]: [...seenA11y].sort(), [KEY_LAYOUT]: [...seenLayout].sort(), [KEY_TOUCH]: [...seenTouch].sort(), [KEY_CLASSES]: [...seenClasses].sort() }, null, 2)}\n`);
}
const cell = (dir, f) => (existsSync(join(OUT, dir, f)) ? `<img loading="lazy" src="${dir}/${f}">` : '<em>—</em>');
const rows = results
  .sort((a, b) => b.problems.length - a.problems.length)
  .map((r) => {
    const f = r.file.replace('/', '__');
    return `<section class="${r.problems.length ? 'ko' : 'ok'}"><h2>${r.file}</h2>${r.problems.length ? `<ul>${r.problems.map((p) => `<li>${p.replace(/</g, '&lt;')}</li>`).join('')}</ul>` : ''}` +
      `<div class="g"><figure>${cell('reference', f)}<figcaption>Référence</figcaption></figure><figure>${cell('actual', f)}<figcaption>Ce run</figcaption></figure><figure>${cell('diff', f)}<figcaption>Différences</figcaption></figure></div></section>`;
  })
  .join('\n');
writeFileSync(join(OUT, 'index.html'), `<!doctype html><meta charset="utf-8"><title>Tests visuels</title><style>
body{font:14px system-ui;background:#111;color:#eee;margin:24px}section{margin:0 0 32px;padding:12px;border-radius:8px;background:#1b1b1f}
section.ko{outline:2px solid #e5484d}h2{font-size:15px;margin:0 0 8px}ul{color:#ffb4b4}.g{display:grid;grid-template-columns:repeat(3,1fr);gap:8px}
img{width:100%;border:1px solid #333}figure{margin:0}figcaption{opacity:.7;font-size:12px}</style>
<h1>Tests visuels : ${results.length - failed.length}/${results.length} conformes</h1>${global.map((g) => `<p style="color:#ffb4b4">${g}</p>`).join('')}${rows}`);

console.log(`\n${results.length - failed.length}/${results.length} captures conformes. Rapport : ${join(OUT, 'index.html')}`);
for (const g of global) console.log(`ÉCHEC ${g}`);
if (process.env.GITHUB_STEP_SUMMARY) writeFileSync(process.env.GITHUB_STEP_SUMMARY, lines.join('\n') + '\n', { flag: 'a' });
if (SELF_TEST) {
  // Le détecteur doit voir la panne par le rendu lui-même, pas seulement par la requête en échec.
  const seen = results.filter((r) => r.problems.some((p) => /classe sans aucune règle CSS|textes collés|boutons collés|chevauchement/.test(p)));
  console.log(`autotest : ${seen.length}/${results.length} captures signalent la page sans style`);
  if (seen.length !== results.length) process.exitCode = 1;
} else if (!UPDATE && !UPDATE_BASELINES && (failed.length > 0 || global.length > 0)) process.exitCode = 1;
