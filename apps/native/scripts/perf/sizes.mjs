// Tailles des livrables : APK Android publié (R8) et son code (dex), paquet de bureau (.deb), image de l'app de bureau
// (Java réduit embarqué, jar, archive AppCDS). Sortie JSON lue par perf-report.mjs.
//
// Usage : node scripts/perf/sizes.mjs [--apk app-release.apk] [--app <dossier de l'app de bureau>] [--deb paquet.deb]
//         [--out build/perf/sizes.json]
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const args = process.argv.slice(2);
const opt = (name) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : undefined;
};

/** Taille cumulée d'un dossier (fichiers réels, liens non suivis). */
function dirBytes(dir, filter = () => true) {
  let total = 0;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, entry.name);
    if (entry.isDirectory()) total += dirBytes(p, filter);
    else if (entry.isFile() && filter(p)) total += fs.statSync(p).size;
  }
  return total;
}

const result = {};
const apk = opt('apk');
if (apk) {
  result['android.apk.releaseBytes'] = fs.statSync(apk).size;
  // Code Java/Kotlin après R8 : tailles décompressées des classes*.dex (`unzip -l` : taille, date, heure, nom).
  const listing = execFileSync('unzip', ['-l', apk], { encoding: 'utf8' });
  result['android.apk.dexBytes'] = listing
    .split('\n')
    .map((l) => l.trim().split(/\s+/))
    .filter((f) => f.length >= 4 && /^classes\d*\.dex$/.test(f[3]))
    .reduce((sum, f) => sum + Number(f[0]), 0);
}
const app = opt('app');
if (app) {
  result['desktop.dist.appBytes'] = dirBytes(app);
  result['desktop.dist.runtimeBytes'] = dirBytes(path.join(app, 'lib/runtime'));
  result['desktop.dist.jarsBytes'] = dirBytes(path.join(app, 'lib/app'), (p) => p.endsWith('.jar'));
  const jsa = path.join(app, 'lib/app/app.jsa');
  result['desktop.dist.appCdsBytes'] = fs.existsSync(jsa) ? fs.statSync(jsa).size : 0;
}
const deb = opt('deb');
if (deb) result['desktop.deb.bytes'] = fs.statSync(deb).size;

console.log(JSON.stringify(result, null, 2));
const out = opt('out');
if (out) {
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, JSON.stringify(result, null, 2) + '\n');
}
