// Tests unitaires de la couverture des lignes modifiées Kotlin (kt-diff-coverage.mjs) : rapport Kover JaCoCo XML réduit
// et diffs factices. Le seuil est de 90 % des lignes exécutables ajoutées ou modifiées.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

import {
  COVERAGE_EXCLUSIONS_PATH,
  MIN_KT_DIFF_COVERAGE,
  addedKotlinLines,
  checkKtDiffCoverage,
  globToRegExp,
  measureKtDiffCoverage,
  parseCoverageExclusions,
  parseKoverXml,
} from './kt-diff-coverage.mjs';
import { listKotlinFiles } from './kt-helpers.mjs';

const FOO = 'apps/native/core/src/commonMain/kotlin/app/laststream/core/api/Foo.kt';
const APP = 'apps/native/ui/src/commonMain/kotlin/app/laststream/ui/shell/App.kt';
const PLAYER = 'apps/native/player/src/desktopMain/kotlin/app/laststream/player/mpv/MpvPlayerEngine.kt';
const RAISON_NATIVE = 'couvert par le smoke du .deb installé (native-perf)';

/** Rapport Kover réduit : un paquet, un fichier, lignes {nr: ci}. */
function report(pkg, file, lines) {
  const rows = Object.entries(lines)
    .map(([nr, ci]) => `      <line nr="${nr}" mi="${ci ? 0 : 2}" ci="${ci}" mb="0" cb="0"/>`)
    .join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<report name="laststream-native">\n  <package name="${pkg}">\n    <sourcefile name="${file}">\n${rows}\n      <counter type="LINE" missed="1" covered="1"/>\n    </sourcefile>\n  </package>\n</report>\n`;
}

/** Diff `--unified=0` d'un fichier où les lignes start..start+count-1 sont ajoutées. */
function diffAdded(file, start, count) {
  const plus = Array.from({ length: count }, (_, i) => `+line ${start + i}`).join('\n');
  return `diff --git a/${file} b/${file}\nindex 1111111..2222222 100644\n--- a/${file}\n+++ b/${file}\n@@ -${start - 1},0 +${start},${count} @@\n${plus}\n`;
}

test('parseKoverXml : paquets et fichiers JaCoCo lus ; un fichier présent deux fois garde le plus grand compte par ligne', () => {
  const xml = report('app/laststream/core/api', 'Foo.kt', { 5: 3, 6: 0, 7: 2 }) + report('app/laststream/core/api', 'Foo.kt', { 6: 1 });
  const parsed = parseKoverXml(xml);
  assert.deepEqual([...parsed.keys()], ['app/laststream/core/api/Foo.kt']);
  assert.deepEqual([...parsed.get('app/laststream/core/api/Foo.kt')], [
    [5, 3],
    [6, 1],
    [7, 2],
  ]);
});

test('addedKotlinLines : lignes de production seulement ; tests, fichiers de build et hors sources exclus', () => {
  const diff = [
    diffAdded(FOO, 5, 3),
    diffAdded('apps/native/core/src/commonTest/kotlin/app/laststream/core/api/FooTest.kt', 1, 2),
    diffAdded('apps/native/core/build.gradle.kts', 1, 1),
    diffAdded(APP, 10, 1),
  ].join('');
  const added = addedKotlinLines(diff);
  assert.deepEqual([...added.keys()], ['app/laststream/core/api/Foo.kt', 'app/laststream/ui/shell/App.kt']);
  assert.deepEqual(added.get('app/laststream/core/api/Foo.kt'), { path: FOO, lines: [5, 6, 7] });
});

test('measureKtDiffCoverage : seules les lignes présentes dans le rapport comptent ; un fichier absent n’en compte aucune', () => {
  const added = addedKotlinLines(diffAdded(FOO, 5, 4) + diffAdded(APP, 1, 2));
  // Foo : 5 couverte, 6 non couverte, 7 couverte, 8 absente du rapport (non exécutable) ; App absent du rapport.
  const parsed = parseKoverXml(report('app/laststream/core/api', 'Foo.kt', { 5: 3, 6: 0, 7: 2 }));
  const result = measureKtDiffCoverage(added, parsed);
  assert.equal(result.total, 3);
  assert.equal(result.covered, 2);
  assert.deepEqual(result.missed, [`${FOO}:6`]);
  assert.ok(Math.abs(result.ratio - 2 / 3) < 1e-9);
});

test('checkKtDiffCoverage : 9 lignes couvertes sur 10 passent le seuil de 90 %, 8 sur 10 l’échouent', () => {
  assert.equal(MIN_KT_DIFF_COVERAGE, 0.9);
  const diff = diffAdded(FOO, 1, 10);
  const nine = Object.fromEntries(Array.from({ length: 10 }, (_, i) => [i + 1, i === 0 ? 0 : 1]));
  const eight = Object.fromEntries(Array.from({ length: 10 }, (_, i) => [i + 1, i < 2 ? 0 : 1]));
  const ok = checkKtDiffCoverage({ diff, reportXml: report('app/laststream/core/api', 'Foo.kt', nine) });
  assert.equal(ok.exitCode, 0);
  assert.equal(ok.covered, 9);
  assert.equal(ok.total, 10);
  const ko = checkKtDiffCoverage({ diff, reportXml: report('app/laststream/core/api', 'Foo.kt', eight) });
  assert.equal(ko.exitCode, 1);
  assert.deepEqual(ko.missed, [`${FOO}:1`, `${FOO}:2`]);
});

test('checkKtDiffCoverage : aucune ligne exécutable ajoutée (ex. interfaces seules) : pas d’échec', () => {
  const result = checkKtDiffCoverage({ diff: diffAdded(APP, 1, 3), reportXml: report('app/laststream/core/api', 'Foo.kt', { 5: 1 }) });
  assert.deepEqual([result.total, result.exitCode], [0, 0]);
});

test('globToRegExp : * ne traverse pas un dossier, ** oui, le point et les autres caractères sont littéraux', () => {
  const re = globToRegExp('apps/native/x/mpv/MpvLib*.kt');
  assert.ok(re.test('apps/native/x/mpv/MpvLib.kt'));
  assert.ok(re.test('apps/native/x/mpv/MpvLibExtra.kt'));
  assert.ok(!re.test('apps/native/x/mpv/sub/MpvLib.kt'));
  assert.ok(!re.test('apps/native/x/mpv/MpvLibXkt'));
  assert.ok(globToRegExp('apps/**/MpvLoader.kt').test('apps/native/player/mpv/MpvLoader.kt'));
  assert.ok(!globToRegExp('apps/native/a+b.kt').test('apps/native/aab.kt'));
});

test('parseCoverageExclusions : une exclusion sans raison non vide, sans motif ou hors .kt est refusée', () => {
  assert.throws(() => parseCoverageExclusions({ exclusions: [{ pattern: PLAYER, reason: '   ' }] }), /raison vide/);
  assert.throws(() => parseCoverageExclusions({ exclusions: [{ pattern: PLAYER }] }), /raison vide/);
  assert.throws(() => parseCoverageExclusions({ exclusions: [{ reason: RAISON_NATIVE }] }), /« pattern » manquant/);
  assert.throws(() => parseCoverageExclusions({ exclusions: [{ pattern: 'apps/native/build.gradle.kts', reason: RAISON_NATIVE }] }), /\.kt/);
  assert.throws(() => parseCoverageExclusions({}), /tableau « exclusions »/);
  assert.equal(parseCoverageExclusions({ exclusions: [{ pattern: PLAYER, reason: RAISON_NATIVE }] })[0].reason, RAISON_NATIVE);
});

test('coverage-exclusions.json commité : valide, chaque raison renvoie au smoke natif, chaque motif touche un source existant', () => {
  const entries = parseCoverageExclusions(JSON.parse(fs.readFileSync(COVERAGE_EXCLUSIONS_PATH, 'utf8')));
  assert.ok(entries.length > 0);
  const sources = listKotlinFiles();
  for (const entry of entries) {
    assert.match(entry.reason, /couvert par le smoke du \.deb installé \(native-perf\)/, entry.pattern);
    assert.ok(sources.some((f) => entry.regexp.test(f)), `aucun source ne correspond à ${entry.pattern} (exclusion périmée ?)`);
  }
});

test('exclusions : les lignes d’un fichier exclu sortent du calcul et sont listées à part ; les autres lignes restent exigées', () => {
  const diff = diffAdded(PLAYER, 5, 2) + diffAdded(FOO, 1, 10);
  const nine = Object.fromEntries(Array.from({ length: 10 }, (_, i) => [i + 1, i === 0 ? 0 : 1]));
  const reportXml = report('app/laststream/player/mpv', 'MpvPlayerEngine.kt', { 5: 0, 6: 0 }) + report('app/laststream/core/api', 'Foo.kt', nine);
  const exclusions = parseCoverageExclusions({ exclusions: [{ pattern: PLAYER, reason: RAISON_NATIVE }] });

  const sans = checkKtDiffCoverage({ diff, reportXml });
  assert.deepEqual([sans.covered, sans.total, sans.exitCode], [9, 12, 1]);

  const avec = checkKtDiffCoverage({ diff, reportXml, exclusions });
  assert.deepEqual([avec.covered, avec.total, avec.exitCode], [9, 10, 0]);
  assert.deepEqual(avec.missed, [`${FOO}:1`]);
  assert.deepEqual(avec.excluded, [{ file: PLAYER, reason: RAISON_NATIVE, lines: [5, 6] }]);
});

test('exclusions : un fichier exclu qui n’est pas dans le rapport ne produit aucune ligne listée', () => {
  const exclusions = parseCoverageExclusions({ exclusions: [{ pattern: PLAYER, reason: RAISON_NATIVE }] });
  const result = measureKtDiffCoverage(addedKotlinLines(diffAdded(PLAYER, 1, 3)), parseKoverXml(''), exclusions);
  assert.deepEqual([result.total, result.excluded], [0, []]);
});
