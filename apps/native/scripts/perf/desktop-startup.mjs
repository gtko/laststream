// Démarrage de l'app de bureau : lance la VRAIE distribution (createDistributable : lanceur jpackage + Java réduit
// embarqué) plusieurs fois et mesure, de l'extérieur, le temps jusqu'à la première image et jusqu'à l'accueil rempli
// (repères `laststream-perf …` écrits par DesktopPerf), puis la mémoire résidente (RSS) après 10 s.
//
// Usage : node scripts/perf/desktop-startup.mjs [--app <dossier de l'app>] [--runs 5] [--rss-after 10] [--out fichier.json]
//         [--jvm "-XX:… -XX:…"]   (options JVM ajoutées pour comparer des réglages, via JAVA_TOOL_OPTIONS)
// Sous Linux sans écran : xvfb-run -a -s "-screen 0 1920x1080x24" node scripts/perf/desktop-startup.mjs
// Le premier lancement (caches disque froids) est écarté ; les valeurs retenues sont des médianes.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const args = process.argv.slice(2);
const opt = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : fallback;
};
const appDir = path.resolve(opt('app', path.join(ROOT, 'desktopApp/build/compose/binaries/main/app/Laststream Natif')));
const runs = Number(opt('runs', '5'));
const rssAfterMs = Number(opt('rss-after', '10')) * 1000;
const out = opt('out', null);
const extraJvm = opt('jvm', '');

const binDir = path.join(appDir, 'bin');
const launcher = path.join(binDir, fs.readdirSync(binDir)[0]);

export const median = (values) => {
  const v = values.filter((x) => Number.isFinite(x)).sort((a, b) => a - b);
  if (v.length === 0) return NaN;
  const m = Math.floor(v.length / 2);
  return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2;
};

/** RSS et PSS (Ko → Mo) d'un processus Linux. */
function memoryOf(pid) {
  const status = fs.readFileSync(`/proc/${pid}/status`, 'utf8');
  const rss = Number(/VmRSS:\s+(\d+)/.exec(status)?.[1] ?? NaN) / 1024;
  let pss = NaN;
  try {
    pss = Number(/Pss:\s+(\d+)/.exec(fs.readFileSync(`/proc/${pid}/smaps_rollup`, 'utf8'))?.[1] ?? NaN) / 1024;
  } catch { /* noyau sans smaps_rollup */ }
  return { rss, pss };
}

/** Temps CPU consommé par le processus (utilisateur + système), en ms : moins sensible que la durée à une machine chargée. */
function cpuMsOf(pid) {
  try {
    const stat = fs.readFileSync(`/proc/${pid}/stat`, 'utf8');
    const fields = stat.slice(stat.lastIndexOf(')') + 2).split(' ');
    return ((Number(fields[11]) + Number(fields[12])) * 1000) / 100; // utime + stime, en tops de 1/100 s (USER_HZ)
  } catch {
    return NaN;
  }
}

function runOnce() {
  return new Promise((resolve, reject) => {
    const env = {
      ...process.env,
      JAVA_TOOL_OPTIONS: [process.env.JAVA_TOOL_OPTIONS ?? '', '-Dlaststream.perf=true -Dlaststream.demo=home', extraJvm].join(' ').trim(),
    };
    const t0 = performance.now();
    const child = spawn(launcher, [], { env, stdio: ['ignore', 'pipe', 'pipe'] });
    const marks = {};
    const infos = {};
    let log = '';
    let buffer = '';
    child.stdout.on('data', (chunk) => {
      const now = performance.now() - t0;
      buffer += chunk.toString();
      let nl;
      while ((nl = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, nl);
        buffer = buffer.slice(nl + 1);
        const m = /^laststream-perf (\S+) (-?\d+)/.exec(line);
        const info = /^laststream-perf-info (\S+) (.*)$/.exec(line);
        if (info) infos[info[1]] = info[2];
        else if (m && marks[m[1]] === undefined) marks[m[1]] = { wallMs: Math.round(now), selfMs: Number(m[2]), cpuMs: cpuMsOf(child.pid) };
        else log += line + '\n';
      }
    });
    child.stderr.on('data', (chunk) => { log += chunk.toString(); });
    let memory = null;
    const timer = setTimeout(() => {
      try { memory = memoryOf(child.pid); } catch (e) { log += `mémoire illisible : ${e}\n`; }
      child.kill('SIGTERM');
      setTimeout(() => child.kill('SIGKILL'), 5000).unref();
    }, rssAfterMs);
    child.on('exit', (code, signal) => {
      clearTimeout(timer);
      if (!memory) return reject(new Error(`l'app s'est arrêtée avant ${rssAfterMs / 1000} s (code ${code}, signal ${signal}) :\n${log.slice(-4000)}`));
      if (!marks['first-frame'] || !marks.home) return reject(new Error(`repères absents (${JSON.stringify(marks)}) :\n${log.slice(-4000)}`));
      resolve({ marks, memory, infos });
    });
  });
}

const samples = [];
for (let i = 0; i <= runs; i++) {
  const r = await runOnce();
  const label = i === 0 ? 'écarté (à froid)' : `${i}/${runs}`;
  console.log(`lancement ${label} : première image ${r.marks['first-frame'].wallMs} ms, accueil ${r.marks.home.wallMs} ms (CPU ${r.marks.home.cpuMs} ms), RSS ${r.memory.rss.toFixed(0)} Mo, PSS ${r.memory.pss.toFixed(0)} Mo`);
  if (i > 0) samples.push(r);
  if (i === 0) console.log(`moteur de rendu Skiko : ${r.infos['render-api'] ?? 'inconnu'}`);
}
const result = {
  'desktop.startup.firstFrameMs': median(samples.map((s) => s.marks['first-frame'].wallMs)),
  'desktop.startup.homeMs': median(samples.map((s) => s.marks.home.wallMs)),
  'desktop.startup.homeCpuMs': median(samples.map((s) => s.marks.home.cpuMs)),
  'desktop.memory.rssMb10s': Math.round(median(samples.map((s) => s.memory.rss))),
  'desktop.memory.pssMb10s': Math.round(median(samples.map((s) => s.memory.pss))),
  // Moteur de rendu de Skiko (information : SOFTWARE_* sous Xvfb, OPENGL / DIRECT3D / METAL attendu sur un vrai PC).
  'desktop.renderApi': samples[0]?.infos['render-api'] ?? 'inconnu',
};
console.log(JSON.stringify(result, null, 2));
if (out) {
  fs.mkdirSync(path.dirname(path.resolve(out)), { recursive: true });
  fs.writeFileSync(out, JSON.stringify(result, null, 2) + '\n');
}
