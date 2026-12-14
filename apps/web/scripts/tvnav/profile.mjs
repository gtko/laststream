// Profilage local d'un parcours télécommande (pas en CI) : node scripts/tvnav/profile.mjs [--throttle=6] [--hash=#/...]
import { chromium } from 'playwright';
import { preview } from 'vite';
import { resolve } from 'node:path';
import { writeFileSync, mkdirSync } from 'node:fs';
import { VIEWPORTS } from '../visual/screens.mjs';
import { installNetwork, makeDemoClip } from '../visual/network.mjs';

const ROOT = resolve(import.meta.dirname, '..', '..');
const arg = (k, d) => process.argv.find((a) => a.startsWith(`--${k}=`))?.slice(k.length + 3) ?? d;
const THROTTLE = Number(arg('throttle', '6'));
const HASH = arg('hash', '');
const KEYS = arg('keys', 'ArrowRight*8,ArrowDown*5,ArrowUp*5').split(',').flatMap((s) => { const [k, n] = s.split('*'); return Array(Number(n || 1)).fill(k); });
const OUT = arg('out', '/tmp/prof');
const INJECT = arg('css', '');
const LITE = arg('lite', '1') === '1';
mkdirSync(OUT, { recursive: true });
const server = await preview({ configFile: false, root: ROOT, logLevel: 'warn', preview: { host: '127.0.0.1', port: 4191, strictPort: false } });
const base = server.resolvedUrls.local[0].replace(/\/$/, '');
const browser = await chromium.launch({ headless: true, executablePath: process.env.VISUAL_CHROMIUM || '/opt/pw-browsers/chromium', args: ['--enable-gpu-rasterization', '--ignore-gpu-blocklist'] });
const context = await browser.newContext({ ...VIEWPORTS.tv, deviceScaleFactor: 1.5, locale: 'fr-FR', colorScheme: 'dark', serviceWorkers: 'block' });
await installNetwork(context, { base, clip: makeDemoClip(OUT) });
const page = await context.newPage();
await page.addInitScript(() => { const o = CSSStyleDeclaration.prototype.setProperty; window.__sp = {}; CSSStyleDeclaration.prototype.setProperty = function (k, ...r) { if (this === document.documentElement.style) { const st = k + ' ' + (new Error().stack || '').split('\n').slice(2, 4).map((l) => l.trim()).join(' < '); window.__sp[st] = (window.__sp[st] || 0) + 1; } return o.call(this, k, ...r); }; });
if (arg('notint', '0') === '1') await page.addInitScript(() => { const o = CSSStyleDeclaration.prototype.setProperty; CSSStyleDeclaration.prototype.setProperty = function (k, ...r) { if (this === document.documentElement.style && (k === '--bg' || k === '--ls-glow')) return; return o.call(this, k, ...r); }; });
if (LITE) await page.addInitScript(() => {
  const set = () => { const r = document.documentElement; if (r && r.dataset.tvLite !== '1') r.dataset.tvLite = '1'; };
  set(); document.addEventListener('readystatechange', set); setInterval(set, 30);
});
await page.addInitScript(() => {
  const agg = (window.__cb = {});
  const wrap = (kind, orig) => function (fn, ...rest) {
    const st = (new Error().stack || '').split('\n').slice(2, 5).map((l) => l.trim().replace(/https?:\/\/[^/]+\/assets\//, '')).join(' < ');
    return orig.call(this, function (...a) { const t = performance.now(); try { return fn.apply(this, a); } finally { const d = performance.now() - t; if (window.__rec) { const k = kind + ' ' + st; const e = (agg[k] ??= { n: 0, t: 0, max: 0 }); e.n++; e.t += d; e.max = Math.max(e.max, d); } } }, ...rest);
  };
  window.requestAnimationFrame = wrap('raf', window.requestAnimationFrame);
  window.setTimeout = wrap('timeout', window.setTimeout);
  const ael = EventTarget.prototype.addEventListener;
  EventTarget.prototype.addEventListener = function (type, fn, o) {
    if (typeof fn !== 'function' || !['keydown', 'scroll', 'load', 'focusin', 'focus', 'transitionend'].includes(type)) return ael.call(this, type, fn, o);
    const st = (new Error().stack || '').split('\n').slice(2, 4).map((l) => l.trim().replace(/https?:\/\/[^/]+\/assets\//, '')).join(' < ');
    const w = function (...a) { const t = performance.now(); try { return fn.apply(this, a); } finally { const d = performance.now() - t; if (window.__rec) { const k = type + ' ' + st; const e = (agg[k] ??= { n: 0, t: 0, max: 0 }); e.n++; e.t += d; e.max = Math.max(e.max, d); } } };
    (fn.__w ??= w);
    return ael.call(this, type, w, o);
  };
});
await page.goto(`${base}/?demo=1&clean=1&whoauto=0&profile=alex${HASH}`, { waitUntil: 'domcontentloaded' });
await page.waitForTimeout(6000);
const DROP = arg('drop', '');
if (DROP) console.log('dropped', await page.evaluate((subs) => { let n = 0; const walk = (list) => { for (let i = list.length - 1; i >= 0; i--) { const r = list[i]; if (r.cssRules && !r.selectorText) walk(r.cssRules); else if (r.selectorText && subs.some((x) => r.selectorText.includes(x))) { list === r.parentRule?.cssRules ? r.parentRule.deleteRule(i) : r.parentStyleSheet.deleteRule(i); n++; } } }; for (const sh of document.styleSheets) { try { walk(sh.cssRules); } catch (_) { /* */ } } return n; }, DROP.split('|')));
if (INJECT) await page.addStyleTag({ content: INJECT });
for (const k of arg('pre', '').split(',').filter(Boolean)) { await page.keyboard.press(k); await page.waitForTimeout(700); }
const cdp = await context.newCDPSession(page);
await cdp.send('Emulation.setCPUThrottlingRate', { rate: THROTTLE });
await page.waitForTimeout(1500);
// Durée des images vues par la page : rAF + Long Animation Frames.
await page.evaluate(() => {
  window.__frames = []; let last = performance.now();
  const tick = (t) => { window.__frames.push(t - last); last = t; requestAnimationFrame(tick); }; requestAnimationFrame(tick);
  window.__loaf = [];
  try { new PerformanceObserver((l) => { for (const e of l.getEntries()) window.__loaf.push({ d: e.duration, block: e.blockingDuration, render: e.renderStart ? e.duration - (e.renderStart - e.startTime) : 0, style: e.styleAndLayoutStart ? e.startTime + e.duration - e.styleAndLayoutStart : 0, scripts: (e.scripts || []).map((s) => ({ d: s.duration, src: (s.sourceFunctionName || '') + ' ' + (s.invoker || ''), fl: s.forcedStyleAndLayoutDuration })) }); }).observe({ type: 'long-animation-frame', buffered: false }); } catch (_) { /* */ }
});
await page.evaluate(() => { window.__rec = true; window.__mut = {};
  new MutationObserver((ms) => { for (const m of ms) { const el = m.target; const id = el.nodeType === 1 ? el.tagName.toLowerCase() + (el.id ? '#' + el.id : '') + (typeof el.className === 'string' && el.className ? '.' + el.className.trim().split(/\s+/).slice(0, 2).join('.') : '') : 'text'; const k = m.type + ' ' + (m.attributeName || '') + ' ' + id.slice(0, 60) + (m.attributeName === 'class' && el === document.documentElement ? ' OLD=' + m.oldValue + ' NEW=' + el.className : ''); window.__mut[k] = (window.__mut[k] || 0) + 1; } }).observe(document.documentElement, { subtree: true, attributes: true, attributeOldValue: true, childList: true, characterData: true });
});
await browser.startTracing(page, { path: `${OUT}/trace.json`, categories: ['devtools.timeline', 'disabled-by-default-devtools.timeline', 'blink', 'cc', 'gpu', 'v8.execute', 'disabled-by-default-devtools.timeline.frame'] });
for (const k of KEYS) { await page.keyboard.press(k); await page.waitForTimeout(600); }
await browser.stopTracing();
const res = await page.evaluate(() => ({ mut: Object.entries(window.__mut).sort((a, b) => b[1] - a[1]).slice(0, 40), cb: Object.entries(window.__cb).sort((a, b) => b[1].t - a[1].t).slice(0, 25), frames: window.__frames, loaf: window.__loaf, focus: document.activeElement?.className }));
const f = res.frames.slice(1).sort((a, b) => a - b);
const pct = (p) => Math.round(f[Math.floor(f.length * p)] || 0);
const tr = JSON.parse((await import('node:fs')).readFileSync(`${OUT}/trace.json`, 'utf8')); const evs = tr.traceEvents || tr; const st = evs.filter((e) => e.ph === 'X' && e.name === 'UpdateLayoutTree'); const lay = evs.filter((e) => e.ph === 'X' && e.name === 'Layout'); const pnt = evs.filter((e) => e.ph === 'X' && e.name === 'RasterTask');
console.log('STYLE n=' + st.length + ' ms=' + Math.round(st.reduce((a, e) => a + e.dur, 0) / 1000) + ' maxEl=' + Math.max(0, ...st.map((e) => e.args?.elementCount || 0)) + ' LAYOUT ms=' + Math.round(lay.reduce((a, e) => a + e.dur, 0) / 1000) + ' RASTER ms=' + Math.round(pnt.reduce((a, e) => a + e.dur, 0) / 1000));
console.log(JSON.stringify({ throttle: THROTTLE, frames: f.length, p50: pct(0.5), p90: pct(0.9), p99: pct(0.99), over50: f.filter((x) => x > 50).length, loaf: res.loaf.length }, null, 0));
console.log('SP', JSON.stringify(await page.evaluate(() => [window.__sp, document.documentElement.dataset.tvLite])));
for (const [k, v] of res.mut) console.log('MUT', v, k);
for (const [k, v] of res.cb) console.log(Math.round(v.t), v.n, Math.round(v.max), k.slice(0, 260));
writeFileSync(`${OUT}/loaf.json`, JSON.stringify(res.loaf, null, 1));
await page.screenshot({ path: `${OUT}/end.png` });
await browser.close();
await server.close();
