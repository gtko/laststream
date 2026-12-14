// Parcours télécommande de bout en bout (npm run tvnav) : build de production en mode démo, interface TV (agent webOS),
// réseau factice des tests visuels. Sur chaque écran, de vraies touches (Playwright) descendent toute la page puis la
// remontent, et parcourent chaque rangée de gauche à droite. À chaque pas, des règles de télécommande « façon Netflix » :
// - Bas ne remonte jamais (pas de saut dans la barre du haut ni dans un menu de côté), Haut ne descend jamais ;
// - Bas finit par atteindre le bas de la page (jamais bloqué tant qu'il reste un élément plus bas) ;
// - l'élément choisi est visible, dans l'écran, hors de la barre fixe, et n'est pas une commande « souris » (REMOTE_SKIP) ;
// - gauche / droite restent sur la ligne ; haut / bas gardent la colonne (jamais de dérive de côté) ;
// - l'anneau de l'élément choisi est entier (page-checks.mjs, focusRingIssues).
// Sortie : liste des écarts par écran, code 1 s'il y en a.
import { chromium } from 'playwright';
import { preview } from 'vite';
import { resolve } from 'node:path';
import { VIEWPORTS } from '../visual/screens.mjs';
import { installNetwork, makeDemoClip } from '../visual/network.mjs';
import { mkdirSync, writeFileSync } from 'node:fs';
import { REMOTE_SKIP, tvScreens } from './screens.mjs';
import { focusRingIssues } from '../visual/page-checks.mjs';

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
  // Écran plein posé par-dessus (« Qui regarde ? », « Modifier le profil », fenêtre) : c'est la page, pas un élément fixe ;
  // sa position se compte dans le conteneur qui défile.
  const layerOf = (el) => { for (let p = el; p && p !== document.body; p = p.parentElement) { const pos = getComputedStyle(p).position; if (pos === 'fixed' || pos === 'sticky') { const b = p.getBoundingClientRect(); return b.width >= innerWidth * 0.9 && b.height >= innerHeight * 0.9 ? p : null; } } return null; };
  const scrollerIn = (el, layer) => { for (let p = el.parentElement; p && p !== layer.parentElement; p = p.parentElement) { const oy = getComputedStyle(p).overflowY; if ((oy === 'auto' || oy === 'scroll') && p.scrollHeight > p.clientHeight + 1) return p; } return null; };
  const pinnedIn = (el, layer) => { for (let p = el; p && p !== (layer ?? document.body); p = p.parentElement) { const cs = getComputedStyle(p); if (cs.position === 'fixed' || (cs.position === 'sticky' && (cs.top !== 'auto' || cs.bottom !== 'auto'))) return true; } return false; };
  const layer = layerOf(a);
  const pinned = pinnedIn(a, layer);
  const sc = layer && scrollerIn(a, layer);
  const top = sc ? sc.scrollTop : scrollY;
  const bar = document.querySelector('.topbar');
  const barH = bar && getComputedStyle(bar).position === 'fixed' ? bar.getBoundingClientRect().bottom : 0;
  const label = (a.getAttribute('aria-label') || a.textContent || a.getAttribute('placeholder') || '').trim().replace(/\s+/g, ' ').slice(0, 40);
  const sec = a.closest('section, [data-nav], aside, nav, header');
  // Rangée qui défile de côté (identité stable même si la page ajoute des éléments plus haut).
  let row = null;
  for (let p = a.parentElement; p && p !== document.body; p = p.parentElement) {
    const ox = getComputedStyle(p).overflowX;
    if ((ox === 'auto' || ox === 'scroll') && p.scrollWidth > p.clientWidth + 1) { row = p; break; }
  }
  // Position dans les zones qui défilent en hauteur à l'intérieur de la page (grille du guide TV) : sert à dire « même ligne ».
  let inner = 0;
  for (let p = a.parentElement; p && p !== document.body && p !== document.documentElement; p = p.parentElement) {
    if (p === sc) continue;
    const oy = getComputedStyle(p).overflowY;
    if ((oy === 'auto' || oy === 'scroll') && p.scrollHeight > p.clientHeight + 1) inner += p.scrollTop;
  }
  const rowId = row ? (window.__tvRows ??= new WeakMap()).get(row) ?? (window.__tvRows.set(row, (window.__tvRowN = (window.__tvRowN || 0) + 1)), window.__tvRowN) : null;
  return {
    none: false,
    id: a.tagName.toLowerCase() + (a.className && typeof a.className === 'string' ? '.' + a.className.trim().split(/\s+/).slice(0, 2).join('.') : '') + ' « ' + label + ' »',
    where: sec ? (sec.id || sec.className || sec.tagName).toString().slice(0, 40) : '-',
    x: Math.round(r.left), y: Math.round(r.top + top), iy: Math.round(r.top + top + inner), w: Math.round(r.width), h: Math.round(r.height), cx: Math.round(r.left + r.width / 2),
    vy: Math.round(r.top), vbottom: Math.round(r.bottom), vright: Math.round(r.right),
    pinned, barH: Math.round(barH), row: rowId,
    hidden: r.width === 0 || r.height === 0 || getComputedStyle(a).visibility === 'hidden',
    skipped: !!(skip && a.matches(skip)),
    scrollY: Math.round(top), max: document.documentElement.scrollHeight - innerHeight,
  };
}

/**
 * Juste après Haut / Bas (avant tout défilement) : l'élément choisi est-il, sur sa ligne, le plus proche de la colonne
 * d'où l'on vient ? Sinon le focus a dérivé de côté. Exceptions : choix en cours (saison, filtre), frise de la semaine.
 */
function driftOf(prevCx) {
  const a = document.activeElement;
  const skip = window.__tvSkip;
  if (prevCx == null || !(a instanceof HTMLElement) || a === document.body) return null;
  const fixed = (el) => { for (let p = el; p && p !== document.body; p = p.parentElement) { const cs = getComputedStyle(p); if (cs.position === 'fixed' || (cs.position === 'sticky' && (cs.top !== 'auto' || cs.bottom !== 'auto'))) return true; } return false; };
  if (fixed(a) || a.matches('[aria-pressed="true"], [aria-selected="true"], [aria-checked="true"]') || a.closest('.wk-track')) return null;
  let row = null;
  for (let p = a.parentElement; p && p !== document.body; p = p.parentElement) { const ox = getComputedStyle(p).overflowX; if ((ox === 'auto' || ox === 'scroll') && p.scrollWidth > p.clientWidth + 1) { row = p; break; } }
  const r = a.getBoundingClientRect();
  const cy = r.top + r.height / 2;
  // Éléments entièrement visibles (dans la rangée qui défile, sinon dans l'écran) : une affiche coupée ne compte pas.
  // Positions au moment du choix : on retire le glissement de la rangée depuis la touche.
  const shift = row ? row.scrollLeft - (window.__sx?.get(row) ?? 0) : 0;
  const view = row ? row.getBoundingClientRect() : { left: 0, right: innerWidth };
  const sel = 'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), summary, [tabindex]:not([tabindex="-1"])';
  let best = Infinity;
  let near = '';
  for (const el of (row ?? document).querySelectorAll(sel)) {
    if (skip && el.matches(skip)) continue;
    if (el.closest('[hidden], [inert], dialog:not([open])')) continue;
    // Chrome garde une boîte au contenu d'un <details> fermé : seul son summary compte.
    const shut = el.closest('details:not([open])');
    if (shut && el.parentElement !== shut) continue;
    const b = el.getBoundingClientRect();
    if (!b.width || !b.height || b.top > cy || b.bottom < cy || b.left + shift < view.left - 2 || b.right + shift > view.right + 2 || fixed(el)) continue;
    const d = Math.abs(b.left + shift + b.width / 2 - prevCx);
    if (d < best) { best = d; near = (el.getAttribute('aria-label') || el.textContent || el.tagName).trim().replace(/\s+/g, ' ').slice(0, 40); }
  }
  const dx = Math.abs(r.left + shift + r.width / 2 - prevCx);
  return dx > best + 24 ? `dérive de côté de ${Math.round(dx - best)} px (« ${near} », sur la même ligne, est plus près de la colonne)` : null;
}

/** Après un pas haut / bas : la rangée d'arrivée a-t-elle glissé de côté alors que l'élément y était déjà entier ? */
function rowSlide() {
  const a = document.activeElement;
  if (!(a instanceof HTMLElement) || a === document.body) return null;
  let row = null;
  for (let p = a.parentElement; p && p !== document.body; p = p.parentElement) { const ox = getComputedStyle(p).overflowX; if ((ox === 'auto' || ox === 'scroll') && p.scrollWidth > p.clientWidth + 1) { row = p; break; } }
  if (!row) return null;
  const shift = row.scrollLeft - (window.__sx?.get(row) ?? 0);
  if (Math.abs(shift) < 4) return null;
  const r = a.getBoundingClientRect();
  const v = row.getBoundingClientRect();
  const whole = r.left + shift >= v.left - 1 && r.right + shift <= v.right + 1;
  return whole ? `la rangée a glissé de ${Math.round(Math.abs(shift))} px alors que l'élément y était entier (les rangées avancent seules)` : null;
}

/** Éléments atteignables encore plus bas que `y` (page) : sert à dire « bloqué ». */
function below(y) {
  const skip = window.__tvSkip;
  const sel = 'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select, textarea, [tabindex]:not([tabindex="-1"])';
  const out = [];
  // Écran plein posé par-dessus (« Qui regarde ? », « Modifier le profil », fenêtre) : c'est la page, pas un élément fixe ;
  // sa position se compte dans le conteneur qui défile.
  const layerOf = (el) => { for (let p = el; p && p !== document.body; p = p.parentElement) { const pos = getComputedStyle(p).position; if (pos === 'fixed' || pos === 'sticky') { const b = p.getBoundingClientRect(); return b.width >= innerWidth * 0.9 && b.height >= innerHeight * 0.9 ? p : null; } } return null; };
  const scrollerIn = (el, layer) => { for (let p = el.parentElement; p && p !== layer.parentElement; p = p.parentElement) { const oy = getComputedStyle(p).overflowY; if ((oy === 'auto' || oy === 'scroll') && p.scrollHeight > p.clientHeight + 1) return p; } return null; };
  const pinnedIn = (el, layer) => { for (let p = el; p && p !== (layer ?? document.body); p = p.parentElement) { const cs = getComputedStyle(p); if (cs.position === 'fixed' || (cs.position === 'sticky' && (cs.top !== 'auto' || cs.bottom !== 'auto'))) return true; } return false; };
  const a = document.activeElement;
  const layer = a && a !== document.body ? layerOf(a) : null;
  for (const el of (layer ?? document).querySelectorAll(sel)) {
    if (skip && el.matches(skip)) continue;
    if (el.closest('[hidden], [inert], .topbar, dialog:not([open])')) continue;
    const r = el.getBoundingClientRect();
    if (!r.width || !r.height || getComputedStyle(el).visibility === 'hidden') continue;
    if (pinnedIn(el, layer)) continue;
    const sc = layer && scrollerIn(el, layer);
    if (r.top + (sc ? sc.scrollTop : scrollY) > y + 40) out.push((el.getAttribute('aria-label') || el.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 30));
  }
  return out;
}

/** Rangées entières (avec de quoi focaliser) posées entre deux éléments, en coordonnées de page : Bas les a sautées. */
function rowsBetween([top, bottom]) {
  const sel = 'a[href], button:not([disabled]), [tabindex]:not([tabindex="-1"])';
  const out = [];
  for (const sec of document.querySelectorAll('.row-section')) {
    if (sec.closest('[hidden], [inert]')) continue;
    const r = sec.getBoundingClientRect();
    if (!r.height || r.top + scrollY < top - 4 || r.bottom + scrollY > bottom + 4) continue;
    const f = Array.from(sec.querySelectorAll(sel)).find((el) => { const b = el.getBoundingClientRect(); return b.width && b.height; });
    if (f) out.push((sec.querySelector('.row-title, h2, h3')?.textContent || sec.id || 'rangée').trim().replace(/\s+/g, ' ').slice(0, 40));
  }
  return out;
}

/** Même élément : même description et même place dans la page (deux interrupteurs sans texte se ressemblent). */
const same = (a, b) => a.none === b.none && a.id === b.id && a.x === b.x && a.y === b.y;

async function walk(page, key, rule, through = []) {
  const issues = [];
  const path = [];
  const probes = [];
  const hit = new Set();
  const mark = async () => { for (const sel of through) if (await page.evaluate((q) => document.activeElement?.matches(q) ?? false, sel)) hit.add(sel); };
  await mark(); // point de départ compris
  let prev = await page.evaluate(probe);
  let still = 0;
  for (let i = 0; i < MAX_STEPS; i++) {
    const vertical = key === 'ArrowDown' || key === 'ArrowUp';
    // Défilement de côté de chaque rangée avant la touche : le centrage glisse aussitôt la rangée, la dérive se mesure
    // aux positions au moment du choix.
    if (vertical) await page.evaluate(() => { window.__sx = new Map(); for (const el of document.querySelectorAll('*')) if (el.scrollWidth > el.clientWidth + 1 && el.scrollLeft) window.__sx.set(el, el.scrollLeft); });
    await page.keyboard.press(key);
    // Haut / bas toujours pris par l'appli : sinon la WebView d'Android TV déplace (ou bloque) le focus elle-même.
    const loose = vertical && !prev.none && await page.evaluate(() => window.__tvArrowFree === true);
    if (loose) issues.push(`${key} n°${i + 1} : flèche laissée au navigateur sur ${prev.id} (bloquée sur Android TV)`);
    const drift = vertical && !prev.none && !prev.pinned ? await page.evaluate(driftOf, prev.cx) : null;
    await page.waitForTimeout(SETTLE_MS);
    const cur = await page.evaluate(probe);
    const slid = vertical && !prev.none ? await page.evaluate(rowSlide) : null;
    if (slid && !same(cur, prev)) issues.push(`${key} n°${i + 1} : ${cur.id} : ${slid}`);
    await mark();
    // Anneau de l'élément choisi entier (jamais rogné par une rangée ou un panneau), une fois le glissement fini.
    for (const msg of await page.evaluate(focusRingIssues, { active: true })) if (msg.startsWith('anneau')) issues.push(`${key} n°${i + 1} : ${msg}`);
    path.push(cur.none ? '(rien)' : cur.id + ' @' + cur.y);
    probes.push(cur);
    // Focus inchangé : plus rien à choisir dans ce sens, la page défile pour lire (le focus peut sortir de l'écran, voulu).
    const reading = !cur.none && same(cur, prev);
    if (!reading) for (const msg of rule(prev, cur)) issues.push(`${key} n°${i + 1} : ${msg}`);
    if (!reading && drift && !cur.none && cur.y !== prev.y) issues.push(`${key} n°${i + 1} : ${prev.id} → ${cur.id} : ${drift}`);
    // Bas / Haut passe à la rangée voisine, jamais plusieurs d'un coup (un bloc d'accueil peut porter plusieurs rangées).
    if (!reading && vertical && !cur.none && !prev.none && !cur.pinned && !prev.pinned) {
      const span = key === 'ArrowDown' ? [prev.y + prev.h, cur.y] : [cur.y + cur.h, prev.y];
      const skipped = span[1] > span[0] ? await page.evaluate(rowsBetween, span) : [];
      if (skipped.length) issues.push(`${key} n°${i + 1} : ${prev.id} → ${cur.id} saute ${skipped.length} rangée(s) : ${skipped.join(' | ')}`);
    }
    const moved = !same(cur, prev) || cur.scrollY !== prev.scrollY;
    still = moved ? 0 : still + 1;
    prev = cur;
    if (still >= 2) break;
  }
  for (const sel of through) if (!hit.has(sel)) issues.push(`${key} ne passe jamais par ${sel}`);
  return { issues, path, probes, last: prev };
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
    else if (!cur.pinned && !prev.pinned && cur.iy < prev.iy + prev.h / 2) out.push(`Bas reste sur la même ligne : ${prev.id} (${prev.y}) → ${cur.id} (${cur.y})`);
  }
  return out;
};
const upRule = (prev, cur) => {
  const out = common(cur);
  if (!prev.none && !cur.none && !same(cur, prev) && !cur.pinned && !prev.pinned && cur.y > prev.y + prev.h - 4) out.push(`Haut descend : ${prev.id} (${prev.y}) → ${cur.id} (${cur.y})`);
  else if (!prev.none && !cur.none && !same(cur, prev) && !cur.pinned && !prev.pinned && cur.iy + cur.h > prev.iy + prev.h / 2) out.push(`Haut reste sur la même ligne : ${prev.id} (${prev.y}) → ${cur.id} (${cur.y})`);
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
    if (s.init) await page.addInitScript(...s.init);
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message.split('\n')[0]));
    await page.goto(`${base}/${s.query ?? '?demo=1&clean=1&whoauto=0&profile=alex'}${s.hash}`, { waitUntil: 'domcontentloaded' });
    await page.locator(s.ready).first().waitFor({ state: 'attached', timeout: 30_000 });
    await page.waitForLoadState('networkidle', { timeout: 10_000 }).catch(() => {});
    await page.waitForTimeout(1500);
    // Écrans ouverts depuis un autre (ex. « Modifier le profil ») : clics successifs, puis attente du sélecteur final.
    for (const c of s.clicks ?? []) { await page.locator(c).first().click(); await page.waitForTimeout(SETTLE_MS * 2); }
    if (s.readyAfter) await page.locator(s.readyAfter).first().waitFor({ state: 'visible', timeout: 15_000 });
    await page.evaluate((skip) => {
      window.__tvSkip = skip;
      // Posé après ceux de l'appli : dit si la dernière flèche haut / bas a été prise (preventDefault).
      addEventListener('keydown', (e) => { if (e.key === 'ArrowUp' || e.key === 'ArrowDown') window.__tvArrowFree = !e.defaultPrevented; });
    }, REMOTE_SKIP);
    const issues = [...errors.map((e) => 'erreur JS : ' + e)];
    // À l'ouverture, le focus est sur un élément de l'écran, jamais sur le titre de la page (focalisé par la vue).
    const onTitle = await page.evaluate(() => { const a = document.activeElement; return a && a.matches('h1, h2, h3, [role="heading"]') ? a.textContent.trim().slice(0, 40) : ''; });
    if (onTitle) issues.push(`focus laissé sur le titre de la page à l'ouverture : « ${onTitle} »`);
    for (const k of s.start ?? []) { await page.keyboard.press(k); await page.waitForTimeout(SETTLE_MS); }
    // `through` : éléments que Bas doit traverser (ex. la note en étoiles, d'où il faut pouvoir ressortir).
    const down = await walk(page, 'ArrowDown', downRule, s.through);
    issues.push(...down.issues);
    const left = await page.evaluate(below, down.last.none ? -1 : down.last.y);
    if (left.length) issues.push(`Bas bloqué sur ${down.last.id} alors qu'il reste ${left.length} élément(s) plus bas : ${left.slice(0, 4).join(' | ')}`);
    const up = await walk(page, 'ArrowUp', upRule, s.through);
    issues.push(...up.issues);
    for (const r of s.rows ?? []) {
      // Bloc d'accueil virtualisé (hors de la fenêtre ±3) : on le réhydrate, sinon le focus n'y entre pas.
      const ok = await page.evaluate((sel) => { const el = document.querySelector(sel); if (!(el instanceof HTMLElement)) return false; el.closest('.hb')?.dispatchEvent(new CustomEvent('ls-hydrate-block', { bubbles: true })); el.focus(); return document.activeElement === el; }, r);
      if (!ok) { issues.push(`rangée introuvable ou impossible à focaliser : ${r}`); continue; }
      await page.waitForTimeout(SETTLE_MS);
      // Éléments de la rangée (frise de la semaine comprise : plusieurs affiches par jour) : Droite doit tous les visiter.
      const start = await page.evaluate(probe);
      // Sauf le guide TV : depuis la chaîne, Droite entre voulu dans l'émission en cours, pas dans les passées.
      const total = r.includes('.epg-') ? 0 : await page.evaluate((sel) => Array.from(document.querySelectorAll(sel)).filter((el) => !el.closest('[hidden], [inert]') && el.getBoundingClientRect().width > 0).length, r);
      const side = await walk(page, 'ArrowRight', sideRule);
      issues.push(...side.issues);
      // Éléments différents atteints (le libellé coupé à 40 signes ne suffit pas : place comprise), départ compris.
      const seen = 1 + side.probes.filter((p, k) => !p.none && !same(p, k ? side.probes[k - 1] : start)).length;
      if (total && side.path.length < MAX_STEPS && seen < total) issues.push(`Droite saute des éléments dans ${r} : ${seen} visité(s) sur ${total}`);
    }
    // `hops` : une touche depuis un élément doit mener à un autre (ex. gauche depuis la 1re affiche → clavier de la recherche).
    for (const h of s.hops ?? []) {
      const ok = await page.evaluate((sel) => { const el = document.querySelector(sel); if (!(el instanceof HTMLElement)) return false; el.focus(); return true; }, h.from);
      if (!ok) { issues.push(`élément introuvable : ${h.from}`); continue; }
      await page.waitForTimeout(SETTLE_MS);
      await page.keyboard.press(h.key);
      await page.waitForTimeout(SETTLE_MS);
      const got = await page.evaluate((sel) => document.activeElement?.matches(sel) ? '' : (document.activeElement?.className || document.activeElement?.tagName || '?'), h.to);
      if (got) issues.push(`${h.key} depuis ${h.from} mène à « ${got} » au lieu de ${h.to}`);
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
