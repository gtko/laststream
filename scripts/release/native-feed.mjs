import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { basename } from 'node:path';
import { fileURLToPath } from 'node:url';

const RELEASES = 'https://github.com/gtko/laststream/releases/download/';

export function windowsVersion(code) {
  const m = /^(\d{4})(\d{2})(\d{2})(\d{2})$/.exec(String(code));
  if (!m) throw new Error(`versionCode invalide : ${code} (attendu AAAAMMJJNN)`);
  const [year, month, day, nth] = m.slice(1).map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day || year < 2026) throw new Error(`versionCode invalide : ${code}`);
  const dayOfYear = Math.round((date.getTime() - Date.UTC(year, 0, 1)) / 86_400_000) + 1;
  return `2.${year - 2025}.${dayOfYear * 100 + nth}`;
}

export function nativeFeed({ version, tag, code, apk, exe }) {
  const entry = (build, file) => ({
    build,
    url: `${RELEASES}${tag}/${encodeURIComponent(file.name)}`,
    sha256: createHash('sha256').update(file.bytes).digest('hex'),
    size: file.bytes.length,
  });
  return { version, android: entry(String(code), apk), windows: entry(windowsVersion(code), exe) };
}

function main([command, ...args]) {
  if (command === 'windows-version') return windowsVersion(args[0]);
  const arg = (name) => {
    const i = args.indexOf(`--${name}`);
    if (i < 0 || !args[i + 1]) throw new Error(`--${name} attendu`);
    return args[i + 1];
  };
  const file = (path) => ({ name: basename(path), bytes: readFileSync(path) });
  if (command !== 'feed') throw new Error('Usage : native-feed.mjs windows-version <code> | feed --version --tag --code --apk --exe');
  return JSON.stringify(nativeFeed({ version: arg('version'), tag: arg('tag'), code: arg('code'), apk: file(arg('apk')), exe: file(arg('exe')) }), null, 2);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  try {
    process.stdout.write(`${main(process.argv.slice(2))}\n`);
  } catch (e) {
    console.error(e.message);
    process.exitCode = 1;
  }
}
