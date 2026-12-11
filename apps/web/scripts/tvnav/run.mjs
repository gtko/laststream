// Parcours télécommande de bout en bout (npm run tvnav) : build de production en mode démo, interface TV (agent webOS),
// réseau factice des tests visuels. Sur chaque écran, de vraies touches (Playwright) descendent toute la page puis la
// remontent, et parcourent chaque rangée de gauche à droite. À chaque pas, des règles de télécommande « façon Netflix » :
// - Bas ne remonte jamais (pas de saut dans la barre du haut ni dans un menu de côté), Haut ne descend jamais ;
// - Bas finit par atteindre le bas de la page (jamais bloqué tant qu'il reste un élément plus bas) ;
// - l'élément choisi est visible, dans l'écran, hors de la barre fixe, et n'est pas une commande « souris » (REMOTE_SKIP) ;
// - gauche / droite restent sur la ligne.
// Sortie : liste des écarts par écran, code 1 s'il y en a.
import { chromium } from 'playwright';
import { preview } from 'vite';
import { resolve } from 'node:path';
import { VIEWPORTS } from '../visual/screens.mjs';
import { installNetwork, makeDemoClip } from '../visual/network.mjs';
import { mkdirSync, writeFileSync } from 'node:fs';
import { REMOTE_SKIP, tvScreens } from './screens.mjs';

const ROOT = resolve(import.meta.dirname, '..', '..');
const OUT = resolve(ROOT, 'tvnav-out');
const ONLY = new Set((process.argv.find((a) => a.startsWith('--only='))?.slice(7) || '').split(',').filter(Boolean));
const MAX_STEPS = 80;
const SETTLE_MS = 380; // une touche toutes les 380 ms : le glissement doux a fini

mkdirSync(OUT, { recursive: true });
const server = await preview({ configFile: false, root: ROOT, logLevel: 'warn', preview: { host: '127.0.0.1', port: 4190, strictPort: false } });
const base = server.resolvedUrls.local[0].replace(/\/$/, '');
const exe = process.env.VISUAL_CHROMIUM;
const browser = await chromium.launch({ headless: true, ...(exe ? { executablePath: exe } : {}) });

/** État du focus vu de la page : élément, boîte en coordonnées de page, visibilité. */
function probe() {
  const a = document.activeElement;
  const skip = window.__tvSkip;
  if (!a || a === document.body || a === document.documentElement) return { none: true, scrollY: Math.round(scrollY), max: document.documentElement.scrollHeight - innerHeight };
  const r = a.getBoundingClientRect();
  let pinned = false;
  for (let p = a; p && p !== document.body; p = p.parentElement) {
    const pos = getComputedStyle(p).position;
    if (pos === 'fixed' || pos === 'sticky') { pinned = true; break; }
  }
  const bar = document.querySelector('.topbar');
  const barH = bar && getComputedStyle(bar).position === 'fixed' ? bar.getBoundingClientRect().bottom : 0;
  const label = (a.getAttribute('aria-label') || a.textContent || a.getAttribute('placeholder') || '').trim().replace(/\s+/g, ' ').slice(0, 40);
  const sec = a.closest('section, [data-nav], aside, nav, header');
  return {
    none: false,
    id: a.tagName.toLowerCase() + (a.className && typeof a.className === 'string' ? '.' + a.className.trim().split(/\s+/).slice(0, 2).join('.') : '') + ' « ' + label + ' »',
    where: sec ? (sec.id || sec.className || sec.tagName).toString().slice(0, 40) : '-',
    x: Math.round(r.left), y: Math.round(r.top + scrollY), w: Math.round(r.width), h: Math.round(r.height),
    vy: Math.round(r.top), vbottom: Math.round(r.bottom), vright: Math.round(r.right),
    pinned, barH: Math.round(barH),
    hidden: r.width === 0 || r.height === 0 || getComputedStyle(a).visibility === 'hidden',
    skipped: !!(skip && a.matches(skip)),
    scrollY: Math.round(scrollY), max: document.documentElement.scrollHeight - innerHeight,
  };
}

/** Éléments atteignables encore plus bas que `y` (page) : sert à dire « bloqué ». */
function below(y) {
  const skip = window.__tvSkip;
  const sel = 'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select, textarea, [tabindex]:not([tabindex="-1"])';
  const out = [];
  for (const el of document.querySelectorAll(sel)) {
    if (skip && el.matches(skip)) continue;
    if (el.closest('[hidden], [inert], .topbar, dialog:not([open])')) continue;
    const r = el.getBoundingClientRect();
    if (!r.width || !r.height || getComputedStyle(el).visibility === 'hidden') continue;
    let pinned = false;
    for (let p = el; p && p !== document.body; p = p.parentElement) { const pos = getComputedStyle(p).position; if (pos === 'fixed' || pos === 'sticky') { pinned = true; break; } }
    if (pinned) continue;
    if (r.top + scrollY > y + 40) out.push((el.getAttribute('aria-label') || el.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 30));
  }
  return out;
}

/** Même élément : même description et même place dans la page (deux interrupteurs sans texte se ressemblent). */
const same = (a, b) => a.none === b.none && a.id === b.id && a.x === b.x && a.y === b.y;

async function walk(page, key, rule) {
  const issues = [];
  const path = [];
  let prev = await page.evaluate(probe);
  let still = 0;
  for (let i = 0; i < MAX_STEPS; i++) {
    await page.keyboard.press(key);
    await page.waitForTimeout(SETTLE_MS);
    const cur = await page.evaluate(probe);
    path.push(cur.none ? '(rien)' : cur.id + ' @' + cur.y);
    // Focus inchangé : plus rien à choisir dans ce sens, la page défile pour lire (le focus peut sortir de l'écran, voulu).
    const reading = !cur.none && same(cur, prev);
    if (!reading) for (const msg of rule(prev, cur)) issues.push(`${key} n°${i + 1} : ${msg}`);
    const moved = !same(cur, prev) || cur.scrollY !== prev.scrollY;
    still = moved ? 0 : still + 1;
    prev = cur;
    if (still >= 2) break;
  }
  return { issues, path, last: prev };
}

const common = (cur) => {
  const out = [];
  if (cur.none) return out;
  if (cur.hidden) out.push(`focus sur un élément invisible : ${cur.id}`);
  if (cur.skipped) out.push(`focus sur une commande « souris » (REMOTE_SKIP) : ${cur.id}`);
  if (!cur.pinned && (cur.vbottom < cur.barH + 8 || cur.vy > 720 - 8)) out.push(`focus hors de l'écran : ${cur.id} (y écran ${cur.vy})`);
  if (!cur.pinned && cur.vy < cur.barH - 4) out.push(`focus caché sous la barre du haut : ${cur.id}`);
  return out;
};

const downRule = (prev, cur) => {
  const out = common(cur);
  if (!prev.none && !cur.none && !same(cur, prev)) {
    if (cur.pinned && !prev.pinned) out.push(`Bas saute dans un élément fixe (barre, menu de côté) : ${prev.id} → ${cur.id}`);
    else if (!cur.pinned && !prev.pinned && cur.y + cur.h < prev.y + 4) out.push(`Bas remonte : ${prev.id} (${prev.y}) → ${cur.id} (${cur.y})`);
  }
  return out;
};
const upRule = (prev, cur) => {
  const out = common(cur);
  if (!prev.none && !cur.none && !same(cur, prev) && !cur.pinned && !prev.pinned && cur.y > prev.y + prev.h - 4) out.push(`Haut descend : ${prev.id} (${prev.y}) → ${cur.id} (${cur.y})`);
  return out;
};
const sideRule = (prev, cur) => {
  const out = common(cur);
  if (!prev.none && !cur.none && !same(cur, prev) && !cur.pinned && !prev.pinned && (cur.y > prev.y + prev.h || cur.y + cur.h < prev.y)) out.push(`Droite quitte la ligne : ${prev.id} → ${cur.id}`);
  return out;
};

const context = await browser.newContext({ ...VIEWPORTS.tv, deviceScaleFactor: 1, locale: 'fr-FR', timezoneId: 'Europe/Paris', colorScheme: 'dark', serviceWorkers: 'block' });
await installNetwork(context, { base, clip: makeDemoClip(OUT), extra: tvScreens.extra });
const report = [];
let failed = 0;
try {
  for (const s of tvScreens.list.filter((x) => ONLY.size === 0 || ONLY.has(x.id))) {
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message.split('\n')[0]));
    await page.goto(`${base}/?demo=1&clean=1&whoauto=0&profile=alex${s.hash}`, { waitUntil: 'domcontentloaded' });
    await page.locator(s.ready).first().waitFor({ state: 'attached', timeout: 30_000 });
    await page.waitForLoadState('networkidle', { timeout: 10_000 }).catch(() => {});
    await page.waitForTimeout(1500);
    await page.evaluate((skip) => { window.__tvSkip = skip; }, REMOTE_SKIP);
    const issues = [...errors.map((e) => 'erreur JS : ' + e)];
    for (const k of s.start ?? []) { await page.keyboard.press(k); await page.waitForTimeout(SETTLE_MS); }
    const down = await walk(page, 'ArrowDown', downRule);
    issues.push(...down.issues);
    const left = await page.evaluate(below, down.last.none ? -1 : down.last.y);
    if (left.length) issues.push(`Bas bloqué sur ${down.last.id} alors qu'il reste ${left.length} élément(s) plus bas : ${left.slice(0, 4).join(' | ')}`);
    const up = await walk(page, 'ArrowUp', upRule);
    issues.push(...up.issues);
    for (const r of s.rows ?? []) {
      const ok = await page.evaluate((sel) => { const el = document.querySelector(sel); if (!(el instanceof HTMLElement)) return false; el.focus(); return true; }, r);
      if (!ok) { issues.push(`rangée introuvable : ${r}`); continue; }
      await page.waitForTimeout(SETTLE_MS);
      const side = await walk(page, 'ArrowRight', sideRule);
      issues.push(...side.issues);
    }
    await page.screenshot({ path: resolve(OUT, s.id + '.png') });
    const uniq = [...new Set(issues)];
    failed += uniq.length;
    report.push({ screen: s.id, issues: uniq, down: down.path, up: up.path });
    console.log(`${uniq.length ? 'ÉCHEC' : 'OK   '} ${s.id} (${down.path.length} pas vers le bas)`);
    for (const m of uniq) console.log('      ' + m);
    await page.close();
  }
} finally {
  writeFileSync(resolve(OUT, 'report.json'), JSON.stringify(report, null, 1));
  await browser.close();
  await server.close();
}
process.exit(failed ? 1 : 0);
