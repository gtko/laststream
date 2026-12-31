import { chromium } from 'playwright';
import { preview } from 'vite';
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { VIEWPORTS } from '../visual/screens.mjs';
import { installNetwork, makeDemoClip } from '../visual/network.mjs';

const ROOT = resolve(import.meta.dirname, '..', '..');
const arg = (k, d) => process.argv.find((a) => a.startsWith(`--${k}=`))?.slice(k.length + 3) ?? d;
const OUT = resolve(arg('out', '/tmp/perf'));
const DIST = arg('dist', 'dist');
const DEVICES = arg('devices', 'desktop,mobile,tv').split(',');
const MODES = arg('modes', '0,1').split(',');
const THROTTLE = Number(arg('throttle', '4'));
const IDLE_MS = Number(arg('idle', '8000'));
const FICHES = ['#/movie/1001', '#/tv/2001', '#/movie/1002', '#/tv/2002', '#/movie/1003', '#/tv/2003'];
mkdirSync(OUT, { recursive: true });

function processTree(root) {
  const parents = new Map();
  for (const d of readdirSync('/proc')) {
    if (!/^\d+$/.test(d)) continue;
    try { parents.set(Number(d), Number(readFileSync(`/proc/${d}/stat`, 'utf8').split(') ')[1].split(' ')[1])); } catch (_) {}
  }
  const all = [root];
  for (let i = 0; i < all.length; i++) for (const [pid, ppid] of parents) if (ppid === all[i]) all.push(pid);
  return all;
}

function pssMb(root) {
  let kb = 0;
  for (const pid of processTree(root)) {
    try { kb += Number(/^Pss:\s+(\d+)/m.exec(readFileSync(`/proc/${pid}/smaps_rollup`, 'utf8'))?.[1] || 0); } catch (_) {}
  }
  return Math.round(kb / 1024);
}

const cpuMs = (root) => processTree(root).reduce((sum, pid) => {
  try { const f = readFileSync(`/proc/${pid}/stat`, 'utf8').split(') ')[1].split(' '); return sum + (Number(f[11]) + Number(f[12])) * 10; } catch (_) { return sum; }
}, 0);

const server = await preview({ configFile: false, root: ROOT, build: { outDir: DIST }, logLevel: 'warn', preview: { host: '127.0.0.1', port: 4197, strictPort: false } });
const base = server.resolvedUrls.local[0].replace(/\/$/, '');
const clip = makeDemoClip(OUT);
const results = [];

for (const device of DEVICES) for (const lite of MODES) {
  const launched = await chromium.launchServer({ headless: true, executablePath: process.env.VISUAL_CHROMIUM || undefined });
  const root = launched.process().pid;
  const browser = await chromium.connect(launched.wsEndpoint());
  const context = await browser.newContext({ ...VIEWPORTS[device], locale: 'fr-FR', colorScheme: 'dark', serviceWorkers: 'block' });
  await installNetwork(context, { base, clip });
  const page = await context.newPage();
  const cdp = await context.newCDPSession(page);
  await cdp.send('Performance.enable');
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: THROTTLE });
  const sample = async () => {
    const m = Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.map((x) => [x.name, x.value]));
    return { task: m.TaskDuration * 1000, style: (m.RecalcStyleDuration + m.LayoutDuration) * 1000, script: m.ScriptDuration * 1000, cpu: cpuMs(root) };
  };
  const row = { device, lite };
  const phase = async (name, run) => {
    const a = await sample();
    await run();
    const b = await sample();
    row[name] = { tache: Math.round(b.task - a.task), style: Math.round(b.style - a.style), script: Math.round(b.script - a.script), cpu: b.cpu - a.cpu };
  };
  const memory = async (name) => {
    await cdp.send('HeapProfiler.collectGarbage');
    const c = await cdp.send('Memory.getDOMCounters');
    const heap = await cdp.send('Runtime.getHeapUsage');
    row[name] = { pss: pssMb(root), tas: Math.round(heap.usedSize / 1e5) / 10, noeuds: c.nodes, ecouteurs: c.jsEventListeners };
  };
  await phase('ouverture', async () => {
    await page.goto(`${base}/?demo=1&clean=1&whoauto=0&profile=alex&lite=${lite}#/`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.row-title');
    await page.waitForTimeout(6000);
  });
  await memory('ramOuverture');
  await page.screenshot({ path: `${OUT}/${device}-${lite}-accueil.png` });
  await phase('repos', () => page.waitForTimeout(IDLE_MS));
  await phase('defilement', async () => {
    for (let i = 0; i < 24; i++) { await page.evaluate(() => window.scrollBy(0, innerHeight * 0.6)); await page.waitForTimeout(150); }
    await page.waitForTimeout(800);
  });
  await memory('ramDefilement');
  await page.screenshot({ path: `${OUT}/${device}-${lite}-bas.png` });
  await phase('fiches', async () => {
    for (const hash of FICHES) {
      await page.evaluate((h) => { location.hash = h; }, hash);
      await page.waitForSelector('#detail h1');
      await page.waitForTimeout(1500);
    }
    await page.evaluate(() => { location.hash = '#/'; });
    await page.waitForTimeout(1500);
  });
  await memory('ramFiches');
  results.push(row);
  console.log(JSON.stringify(row));
  await browser.close();
  await launched.close();
}
writeFileSync(`${OUT}/resultats.json`, JSON.stringify(results, null, 1));
await server.close();
