import { createHash } from 'node:crypto';
import { createReadStream, statSync, writeFileSync } from 'node:fs';
import { basename, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

export const DEFAULT_BASE_URL = 'https://app.laststream.app/app/windows';
const INSTALLER_RE = /^Laststream-Setup-(\d+)\.(\d+)\.(\d+)\.exe$/;
const SEMVER_RE = /^(\d+)\.(\d+)\.(\d+)$/;

export function parseInstallerName(name) {
  const m = INSTALLER_RE.exec(name);
  if (!m) throw new Error(`Nom d'installeur inattendu : ${name} (attendu Laststream-Setup-X.Y.Z.exe)`);
  return `${m[1]}.${m[2]}.${m[3]}`;
}

export function versionCode(version) {
  const m = SEMVER_RE.exec(version);
  if (!m) throw new Error(`Version invalide : ${version} (attendu X.Y.Z)`);
  const [major, minor, patch] = [Number(m[1]), Number(m[2]), Number(m[3])];
  if (minor > 999 || patch > 999) throw new Error(`Version hors plage : ${version} (minor et patch <= 999)`);
  return major * 1_000_000 + minor * 1_000 + patch;
}

export function buildManifest({ name, sha256, size, notes = '', publishedAt, baseUrl = DEFAULT_BASE_URL }) {
  const version = parseInstallerName(name);
  if (!/^[0-9a-f]{64}$/.test(sha256)) throw new Error('sha256 invalide (64 caracteres hexadecimaux minuscules attendus)');
  if (!Number.isInteger(size) || size <= 0) throw new Error('size invalide (entier > 0 attendu)');
  const base = baseUrl.replace(/\/+$/, '');
  if (!base.startsWith('https://')) throw new Error('baseUrl doit etre en https');
  const url = `${base}/${name}`;
  return {
    version,
    versionName: version,
    versionCode: versionCode(version),
    publishedAt: publishedAt ?? new Date().toISOString(),
    url,
    sha256,
    size,
    notes,
    versionDesc: `${base}/latest.json`,
    files: [{ name, url, checksum: sha256, os: 'windows' }],
  };
}

export function sha256File(path) {
  return new Promise((resolve, reject) => {
    const hash = createHash('sha256');
    createReadStream(path).on('data', (c) => hash.update(c)).on('error', reject).on('end', () => resolve(hash.digest('hex')));
  });
}

export const arg = (args, flag) => {
  const i = args.indexOf(flag);
  const value = i >= 0 ? args[i + 1] : undefined;
  return value?.startsWith('--') ? undefined : value;
};

async function main(argv) {
  const [cmd, ...rest] = argv;
  if (cmd === 'build') {
    const installer = rest[0]?.startsWith('--') ? undefined : rest[0];
    if (!installer) throw new Error('Usage : build <installeur.exe> [--notes texte] [--out fichier] [--base-url url]');
    const manifest = buildManifest({
      name: basename(installer),
      sha256: await sha256File(installer),
      size: statSync(installer).size,
      notes: arg(rest, '--notes') ?? '',
      baseUrl: arg(rest, '--base-url') ?? DEFAULT_BASE_URL,
    });
    const json = `${JSON.stringify(manifest, null, 2)}\n`;
    const out = arg(rest, '--out');
    if (out) writeFileSync(out, json);
    else process.stdout.write(json);
    return 0;
  }
  console.error('Usage : windows-manifest.mjs build <installeur.exe> [options]');
  return 2;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main(process.argv.slice(2)).then(
    (code) => process.exit(code),
    (e) => {
      console.error(e.message);
      process.exit(1);
    },
  );
}
