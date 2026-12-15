// Concept 9 (Kotlin) — propriétés et mutation sur les paquets purs de apps/native/core (model, sources, i18n).
// (a) Chaque fichier pur de commonMain a un test de propriété référent (commonTest : mentionne une de ses
//     déclarations et utilise checkAll/forAll). Les fichiers sans test sont gelés dans baselines/concept-9.json
//     (« without-properties ») : un nouveau fichier fait échouer, un fichier désormais couvert doit être retiré.
// (b) Si core/build/reports/pitest/mutations.xml existe (./gradlew :core:pitestDesktop), le score de mutation de
//     chaque fichier ne descend pas sous le plancher gelé (« mutation-floors », en %). Sinon : test ignoré.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const CORE = 'apps/native/core';
const MAIN_PKG_DIR = `${CORE}/src/commonMain/kotlin/app/laststream/core`;
const TEST_DIR = `${CORE}/src/commonTest`;
const PURE_PACKAGES = ['model', 'sources', 'i18n'];
const MUTATIONS_XML = path.join(REPO_ROOT, CORE, 'build/reports/pitest/mutations.xml');
const BASELINE = JSON.parse(fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), 'baselines', 'concept-9.json'), 'utf8'));

/** @param {string} rel @returns {string[]} chemins relatifs au dépôt des fichiers .kt sous rel */
function ktFiles(rel) {
  const abs = path.join(REPO_ROOT, rel);
  if (!fs.existsSync(abs)) return [];
  return fs.readdirSync(abs, { withFileTypes: true }).flatMap((e) => {
    const child = `${rel}/${e.name}`;
    return e.isDirectory() ? ktFiles(child) : e.name.endsWith('.kt') ? [child] : [];
  });
}

const read = (rel) => fs.readFileSync(path.join(REPO_ROOT, rel), 'utf8');

/** Noms des types déclarés au premier niveau d'un fichier Kotlin. */
export function declaredNames(source) {
  const names = new Set();
  for (const m of source.matchAll(/^(?:(?:public|internal|data|enum|sealed|abstract|open|value|annotation|private)\s+)*(?:class|object|interface)\s+(\w+)/gm)) names.add(m[1]);
  return names;
}

/** Fichier de test de propriété : utilise checkAll ou forAll (kotest-property). */
export function isPropertyTest(source) {
  return /\b(checkAll|forAll|checkAllSuspend)\b/.test(source);
}

const pureFiles = PURE_PACKAGES.flatMap((p) => ktFiles(`${MAIN_PKG_DIR}/${p}`)).sort();

test('concept 9: chaque fichier pur a un test de propriété référent (sinon gelé comme dette)', () => {
  const propertyTests = ktFiles(TEST_DIR).map(read).filter(isPropertyTest);
  const without = pureFiles.filter((file) => {
    const names = declaredNames(read(file));
    return !propertyTests.some((t) => [...names].some((n) => new RegExp(`\\b${n}\\b`).test(t)));
  });
  const frozen = new Set(BASELINE['without-properties']);
  const added = without.filter((f) => !frozen.has(f));
  assert.deepEqual(added, [], `Nouveau fichier pur sans test de propriété (checkAll/forAll dans commonTest qui mentionne sa classe) :\n${added.join('\n')}`);
  const stale = [...frozen].filter((f) => !without.includes(f));
  assert.deepEqual(stale, [], `Fichiers désormais couverts ou disparus : retirer de without-properties :\n${stale.join('\n')}`);
});

/** Score de mutation (%) par fichier source de commonMain, d'après mutations.xml de Pitest. */
export function mutationScores(xml, files) {
  const tally = new Map();
  for (const m of xml.matchAll(/<mutation [^>]*status='(\w+)'[^>]*>\s*<sourceFile>([^<]*)<\/sourceFile>\s*<mutatedClass>([^<]*)<\/mutatedClass>/g)) {
    const [, status, sourceFile, mutatedClass] = m;
    const pkgDir = mutatedClass.split('.').slice(0, -1).join('/');
    const file = files.find((f) => f.endsWith(`/${pkgDir}/${sourceFile}`));
    if (!file) continue; // classe hors commonMain (cible desktop seule)
    const t = tally.get(file) ?? { killed: 0, total: 0 };
    t.total += 1;
    if (status === 'KILLED' || status === 'TIMED_OUT' || status === 'MEMORY_ERROR') t.killed += 1;
    tally.set(file, t);
  }
  return new Map([...tally].map(([f, t]) => [f, (100 * t.killed) / t.total]));
}

test('concept 9: le score de mutation par fichier reste au-dessus du plancher gelé', (t) => {
  if (!fs.existsSync(MUTATIONS_XML)) {
    t.skip('core/build/reports/pitest/mutations.xml absent : lancer ./gradlew :core:pitestDesktop dans apps/native');
    return;
  }
  const scores = mutationScores(fs.readFileSync(MUTATIONS_XML, 'utf8'), pureFiles);
  const floors = BASELINE['mutation-floors'];
  const below = [];
  const noFloor = [];
  for (const [file, score] of scores) {
    if (!(file in floors)) noFloor.push(file);
    else if (score < floors[file]) below.push(`${file} : ${score.toFixed(1)} % < plancher ${floors[file]} %`);
  }
  assert.deepEqual(below, [], `Score de mutation sous le plancher (tuer les mutants survivants) :\n${below.join('\n')}`);
  assert.deepEqual(noFloor, [], `Fichier sans plancher dans mutation-floors (ajouter son score actuel) :\n${noFloor.join('\n')}`);
});
