import assert from 'node:assert/strict';
import { test } from 'node:test';
import { androidVersionCode } from './android-version.mjs';
import { nativeFeed, windowsVersion } from './native-feed.mjs';

const parts = (v) => v.split('.').map(Number);
const newer = (a, b) => { const [x, y] = [parts(a), parts(b)]; const i = x.findIndex((n, k) => n !== y[k]); return i >= 0 && x[i] > y[i]; };

test('windowsVersion : jour de l’année et rang du jour', () => {
  assert.equal(windowsVersion(2026122250), '2.1.35650');
  assert.equal(windowsVersion('2026010199'), '2.1.199');
});

test('windowsVersion croît toujours et reste acceptée par MSI', () => {
  const codes = ['2026-01-01', '2026-02-28', '2026-03-01', '2026-12-31', '2027-01-01', '2028-12-31'].flatMap((d) => [0, 1, 49].map((n) => androidVersionCode(d, n)));
  const versions = codes.map(windowsVersion);
  versions.slice(1).forEach((v, i) => assert.ok(newer(v, versions[i]), `${v} après ${versions[i]}`));
  assert.ok(versions.every((v) => parts(v)[2] < 65536));
  assert.ok(newer(versions[0], '2.0.9999'));
});

test('windowsVersion refuse un code inattendu', () => {
  for (const bad of ['', '1', '2026133150', '2026023050', '2025010150']) assert.throws(() => windowsVersion(bad), /invalide/);
});

test('nativeFeed : adresses de la release, empreintes et tailles', () => {
  const f = nativeFeed({ version: '1.0.262', tag: 'v1.0.262', code: 2026122250, apk: { name: 'a.apk', bytes: Buffer.from('abc') }, exe: { name: 'b.exe', bytes: Buffer.from('') } });
  assert.equal(f.android.url, 'https://github.com/gtko/laststream/releases/download/v1.0.262/a.apk');
  assert.equal(f.android.build, '2026122250');
  assert.equal(f.android.sha256, 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  assert.equal(f.android.size, 3);
  assert.equal(f.windows.build, '2.1.35650');
});
