// Tests unitaires des outils des gardes Kotlin (scripts/arch/kt/kt-helpers.mjs) : chemins, lexique, imports,
// règles des concepts sur des sources synthétiques, cliquet ratchet-shrink-only des baselines.
import assert from 'node:assert/strict';
import test from 'node:test';

import {
  SMOKE_FILE,
  analyzeKotlinFile,
  corePackageOf,
  corePackageOfImport,
  findCoreForbiddenImports,
  findKotlinQueriesThatWrite,
  findKtBaselinesLoosening,
  findKtCeilingProblems,
  findModuleCycles,
  isDeclarativeOnly,
  listKotlinFiles,
  measureBaselines,
  measureCorePackageDependencies,
  measureCoeurPurDebt,
  measureHexagonalDebt,
  measureIgnoredTests,
  measureModuleDependencies,
  measurePyramid,
  measureUntestedKotlinFiles,
  moduleOfQualifiedName,
  parseKotlinPath,
  serializeBaseline,
  stripKotlin,
  topLevelDeclarations,
} from './kt-helpers.mjs';

const CORE_MAIN = 'apps/native/core/src/commonMain/kotlin/app/laststream/core';
const CORE_TEST = 'apps/native/core/src/commonTest/kotlin/app/laststream/core';
const UI_MAIN = 'apps/native/ui/src/commonMain/kotlin/app/laststream/ui';
const UI_TEST = 'apps/native/ui/src/desktopTest/kotlin/app/laststream/ui';
const PLAYER_TEST = 'apps/native/player/src/androidHostTest/kotlin/app/laststream/player';
const APP_MAIN = 'apps/native/desktopApp/src/jvmMain/kotlin/app/laststream/desktop';

test('parseKotlinPath : module, sourceSet, test et paquet déduits du chemin ; le reste renvoie null', () => {
  assert.deepEqual(parseKotlinPath(`${CORE_MAIN}/api/Foo.kt`), {
    module: 'core',
    sourceSet: 'commonMain',
    isTest: false,
    pathPackage: 'app.laststream.core.api',
  });
  assert.equal(parseKotlinPath(`${CORE_TEST}/A.kt`).isTest, true);
  assert.equal(parseKotlinPath('apps/native/desktopApp/src/jvmMain/kotlin/app/laststream/desktop/M.kt').sourceSet, 'jvmMain');
  assert.equal(parseKotlinPath('apps/native/androidApp/src/main/kotlin/app/laststream/android/A.kt').sourceSet, 'main');
  assert.equal(parseKotlinPath('apps/native/core/build/generated/app/laststream/core/A.kt'), null);
  assert.equal(parseKotlinPath('apps/native/build.gradle.kts'), null);
});

test('analyzeKotlinFile : refuse un chemin hors des sources Kotlin de l’app native', () => {
  assert.throws(() => analyzeKotlinFile('scripts/arch/x.mjs', ''), /source Kotlin hors/);
});

test('listKotlinFiles : sources .kt de apps/native, hors build/, triées et stables', () => {
  const files = listKotlinFiles();
  assert.ok(files.length > 0, 'aucune source Kotlin trouvée');
  assert.deepEqual(files, [...files].sort());
  assert.ok(files.every((f) => f.endsWith('.kt') && !f.includes('/build/') && parseKotlinPath(f) !== null));
  assert.deepEqual(listKotlinFiles(), files);
});

test('stripKotlin : commentaires imbriqués, chaînes (gabarits, raw, échappées) et littéraux de caractère', () => {
  const code = stripKotlin(
    [
      'val a = 1 // println("x")',
      '/* outer /* inner io.ktor.X */ still comment */ val b = 2',
      'val s = "println(\\"io.ktor\\") ${f("System.getenv")} end"',
      'val c = \'"\'; println(c)',
      'val r = """ "java.io.File"',
      'io.ktor.raw """; println(r)',
    ].join('\n'),
  );
  assert.doesNotMatch(code, /io\.ktor|java\.io|System\.getenv|println\("x"\)/);
  assert.equal(code.match(/println\(/g).length, 2);
  assert.match(code, /val a = 1/);
  assert.match(code, /val b = 2/);
});

test('analyzeKotlinFile : paquet déclaré, imports (joker, alias) lus hors commentaires et chaînes', () => {
  const s = analyzeKotlinFile(
    `${CORE_MAIN}/api/Foo.kt`,
    ['package app.laststream.core.api', 'import io.ktor.client.HttpClient', 'import app.laststream.core.model.*', 'import java.io.File as F', '// import fake.Bad', 'val x = "import not.real"'].join('\n'),
  );
  assert.equal(s.packageName, 'app.laststream.core.api');
  assert.deepEqual(s.imports, ['io.ktor.client.HttpClient', 'app.laststream.core.model.*', 'java.io.File']);
  assert.equal(analyzeKotlinFile(`${CORE_MAIN}/api/Bar.kt`, 'class Bar').packageName, 'app.laststream.core.api');
});

test('corePackageOf et moduleOfQualifiedName : paquets de core et modules gradle, classes à la racine exclues', () => {
  assert.equal(corePackageOf('app.laststream.core.api'), 'api');
  assert.equal(corePackageOf('app.laststream.core'), null);
  assert.equal(corePackageOf('app.laststream.ui.X'), null);
  assert.equal(corePackageOfImport('app.laststream.core.api.X'), 'api');
  assert.equal(corePackageOfImport('app.laststream.core.tmdb.*'), 'tmdb');
  assert.equal(corePackageOfImport('app.laststream.core.Platform'), null);
  assert.equal(corePackageOfImport('app.laststream.core.testGraph'), null, 'fonction de la racine, pas un sous-paquet');
  assert.equal(moduleOfQualifiedName('app.laststream.android.MainActivity'), 'androidApp');
  assert.equal(moduleOfQualifiedName('app.laststream.desktop.Main'), 'desktopApp');
  assert.equal(moduleOfQualifiedName('app.laststream.ui'), 'ui');
  assert.equal(moduleOfQualifiedName('androidx.compose.runtime.State'), null);
  assert.equal(moduleOfQualifiedName('app.laststream.inconnu.X'), null);
});

test('concept 1 : cartes des dépendances et cycle entre modules sur des sources synthétiques', () => {
  const core = analyzeKotlinFile(`${CORE_MAIN}/A.kt`, 'package app.laststream.core\nimport app.laststream.ui.B');
  const ui = analyzeKotlinFile(`${UI_MAIN}/B.kt`, 'package app.laststream.ui\nimport app.laststream.core.A');
  assert.deepEqual(measureModuleDependencies([core, ui]), ['core -> ui', 'ui -> core']);
  assert.deepEqual(findModuleCycles([core, ui]), [['core', 'ui']]);
  assert.deepEqual(findModuleCycles([core]), []);
});

test('concept 1 : arêtes entre paquets de core, racine exclue, intra-paquet ignoré', () => {
  const sources = [
    analyzeKotlinFile(
      `${CORE_MAIN}/api/A.kt`,
      'package app.laststream.core.api\nimport app.laststream.core.data.D\nimport app.laststream.core.api.Inner\nimport app.laststream.core.Platform\nimport app.laststream.core.testGraph',
    ),
    analyzeKotlinFile(`${CORE_MAIN}/Root.kt`, 'package app.laststream.core\nimport app.laststream.core.tmdb.T'),
  ];
  assert.deepEqual(measureCorePackageDependencies(sources), ['api -> data']);
});

test('concept 1 : core n’importe ni ui, ni player, ni androidx.compose', () => {
  const sources = [
    analyzeKotlinFile(
      `${CORE_MAIN}/api/A.kt`,
      'package app.laststream.core.api\nimport app.laststream.ui.Theme\nimport androidx.compose.runtime.State\nimport app.laststream.player.P\nimport app.laststream.core.data.D',
    ),
    analyzeKotlinFile(`${UI_MAIN}/B.kt`, 'package app.laststream.ui\nimport app.laststream.core.A'),
  ];
  assert.deepEqual(findCoreForbiddenImports(sources), [
    `${CORE_MAIN}/api/A.kt :: androidx.compose.runtime.State`,
    `${CORE_MAIN}/api/A.kt :: app.laststream.player.P`,
    `${CORE_MAIN}/api/A.kt :: app.laststream.ui.Theme`,
  ]);
});

test('concept 4 : infrastructure hors paquets adaptateurs, commonMain seulement', () => {
  const sources = [
    analyzeKotlinFile(`${CORE_MAIN}/api/A.kt`, 'package app.laststream.core.api\nimport io.ktor.client.HttpClient'),
    analyzeKotlinFile(
      `${CORE_MAIN}/repo/R.kt`,
      'package app.laststream.core.repo\nimport io.ktor.client.HttpClient\nval e = System.getenv("X")\nimport java.nio.file.Path',
    ),
    analyzeKotlinFile('apps/native/core/src/androidMain/kotlin/app/laststream/core/repo/Android.kt', 'package app.laststream.core.repo\nimport java.io.File'),
  ];
  assert.deepEqual(measureHexagonalDebt(sources), [`${CORE_MAIN}/repo/R.kt :: System.getenv`, `${CORE_MAIN}/repo/R.kt :: io.ktor`, `${CORE_MAIN}/repo/R.kt :: java.nio`]);
});

test('concept 5 : règles du cœur pur (model, i18n), hors tests et chaînes', () => {
  const sources = [
    analyzeKotlinFile(`${CORE_MAIN}/model/A.kt`, 'package app.laststream.core.model\nval s = "println(1)"\nprintln(2)\nval k = Random(42).nextInt()'),
    analyzeKotlinFile(
      `${CORE_MAIN}/i18n/B.kt`,
      'package app.laststream.core.i18n\nval r = Random.nextInt(3)\nval d = Dispatchers.IO\nimport kotlinx.coroutines.*\nsuspend fun w() = delay(5)\nval t = Clock.System.now()',
    ),
    analyzeKotlinFile(`${CORE_MAIN}/model/C.kt`, 'package app.laststream.core.model\nimport kotlinx.coroutines.*'),
    analyzeKotlinFile(`${CORE_MAIN}/repo/D.kt`, 'package app.laststream.core.repo\nprintln(3)'),
    analyzeKotlinFile(`${CORE_TEST}/model/E.kt`, 'package app.laststream.core.model\nprintln(4)'),
  ];
  assert.deepEqual(measureCoeurPurDebt(sources), [
    `${CORE_MAIN}/i18n/B.kt :: Clock.System`,
    `${CORE_MAIN}/i18n/B.kt :: Dispatchers`,
    `${CORE_MAIN}/i18n/B.kt :: Random`,
    `${CORE_MAIN}/i18n/B.kt :: kotlinx.coroutines.delay`,
    `${CORE_MAIN}/model/A.kt :: println`,
  ]);
});

test('concept 6 : une lecture qui écrit est listée ; lecture pure, chaîne ou déclaration sans corps ne le sont pas', () => {
  const code = stripKotlin(`
class Repo {
  private val _state = MutableStateFlow(0)
  fun getCount(): Int { _state.value = 1; return 0 }
  fun getB() = _state.update { it + 1 }
  fun isOn(): Boolean { this.on = true; return true }
  fun hasItem(x: Int) = items.contains(x)
  fun isReady(): Boolean { return this.ready == true }
  fun findText(): String { val s = "store.update(x)"; return s }
  fun getAbstract(): Int
  fun setY() { this.y = 1 }
  fun getBranch() { if (a) { b() } ; return c }
  fun getSaved() { repo.saveState() }
  fun listNames(): List<String> = names.map { it }
  fun loadLater(): Unit { cache.put(k, v) }
  fun getTail() { if (x) { } ; this.q = 2 }
  fun <T> getGeneric(): T { _cache.value += 1; throw E() }
}`);
  assert.deepEqual(findKotlinQueriesThatWrite(code), ['getB', 'getCount', 'getGeneric', 'getSaved', 'getTail', 'isOn', 'loadLater']);
});

test('measureCqrsDebt ignore les tests (scénario via measureBaselines)', () => {
  const testSrc = analyzeKotlinFile(`${CORE_TEST}/T.kt`, 'package app.laststream.core\nfun getX() { this.x = 1 }');
  const mainSrc = analyzeKotlinFile(`${CORE_MAIN}/M.kt`, 'package app.laststream.core\nfun getX() { this.x = 1 }');
  assert.deepEqual(measureBaselines([testSrc, mainSrc])['concept-6.json']['cqrs-queries-that-write'], [`${CORE_MAIN}/M.kt :: getX`]);
});

test('findKtBaselinesLoosening : tableau qui perd, compteur qui baisse OK ; ajout, hausse, suppression refusés', () => {
  const map = (o) => new Map(Object.entries(o));
  const before = map({ 'concept-1.json': { 'module-dependencies': ['a -> b', 'c -> d'] }, 'concept-5.json': { 'coeur-pur-violations': { 'x.kt :: println': 2 } } });
  assert.deepEqual(findKtBaselinesLoosening(before, map({ 'concept-1.json': { 'module-dependencies': ['a -> b'] }, 'concept-5.json': { 'coeur-pur-violations': { 'x.kt :: println': 1 } } })), []);
  assert.deepEqual(
    findKtBaselinesLoosening(before, map({ 'concept-1.json': { 'module-dependencies': ['a -> b', 'e -> f'] }, 'concept-5.json': { 'coeur-pur-violations': { 'x.kt :: println': 3 } } })),
    ['concept-1.json: module-dependencies: + e -> f', 'concept-5.json: coeur-pur-violations: x.kt :: println 2 -> 3'],
  );
  assert.deepEqual(findKtBaselinesLoosening(before, map({ 'concept-1.json': {} })), [
    'concept-1.json: module-dependencies: ratchet supprimé',
    'concept-5.json: baseline supprimée',
  ]);
  // Fichier absent à la base : première introduction, rien à comparer.
  assert.deepEqual(findKtBaselinesLoosening(new Map(), before), []);
});

test('serializeBaseline : clés triées, deux espaces, fin de ligne', () => {
  assert.equal(serializeBaseline({ b: ['x'], a: [] }), '{\n  "a": [],\n  "b": [\n    "x"\n  ]\n}\n');
});

test('concept 7 : déclarations de premier niveau (annotation en tête de ligne retirée, indentation ignorée)', () => {
  assert.deepEqual(topLevelDeclarations('@Composable fun Screen() {}\nprivate val x = 1\n  fun indented() {}\n'), [
    { kind: 'fun', modifiers: [], name: 'Screen' },
    { kind: 'val', modifiers: ['private'], name: 'x' },
  ]);
});

test('concept 7 : fichier purement déclaratif = seulement data class, enum, interface ou typealias', () => {
  assert.equal(isDeclarativeOnly('@Serializable\ndata class A(val x: Int)\nenum class E { X }\nsealed interface I\ntypealias T = Int\n'), true);
  assert.equal(isDeclarativeOnly('@Composable fun Screen() {}\n'), false);
  assert.equal(isDeclarativeOnly('fun f() = 1\n'), false);
  assert.equal(isDeclarativeOnly('sealed class S\n'), false);
  assert.equal(isDeclarativeOnly('object O\n'), false);
  assert.equal(isDeclarativeOnly('const val K = 1\n'), false);
});

test('concept 7 : un test qui porte le nom du fichier, ou qui mentionne une de ses déclarations, le couvre (commentaires et chaînes exclus)', () => {
  const sources = [
    analyzeKotlinFile(`${CORE_MAIN}/api/Tested.kt`, 'package app.laststream.core.api\n\nfun tested() = 1\n'),
    analyzeKotlinFile(`${CORE_TEST}/api/TestedTest.kt`, 'class TestedTest { @Test fun a() {} }\n'),
    analyzeKotlinFile(`${CORE_MAIN}/api/Mentioned.kt`, 'class Mentioned\n'),
    analyzeKotlinFile(`${CORE_TEST}/api/OtherTest.kt`, '@Test fun b() { Mentioned() }\n'),
    analyzeKotlinFile(`${CORE_MAIN}/api/Lonely.kt`, 'class Lonely\n'),
    analyzeKotlinFile(`${CORE_TEST}/api/NoiseTest.kt`, '// Lonely\n@Test fun c() { val s = "Lonely" }\n'),
    analyzeKotlinFile(`${CORE_MAIN}/api/Model.kt`, 'data class Model(val x: Int)\n'),
    analyzeKotlinFile(`${CORE_MAIN}/api/Consts.kt`, 'const val K = 1\n'),
    analyzeKotlinFile(`${APP_MAIN}/Main.kt`, 'fun main() {}\n'),
  ];
  assert.deepEqual(measureUntestedKotlinFiles(sources), [`${CORE_MAIN}/api/Consts.kt`, `${CORE_MAIN}/api/Lonely.kt`]);
});

test('concept 7 : @Ignore compté par fichier de test (commentaires exclus, fichiers de production ignorés)', () => {
  const sources = [
    analyzeKotlinFile(`${CORE_TEST}/A.kt`, '// @Ignore\n@Ignore @Test fun a() {}\n@Ignore\n@Test fun b() {}\n'),
    analyzeKotlinFile(`${CORE_TEST}/B.kt`, '@Test fun c() {}\n'),
    analyzeKotlinFile(`${CORE_MAIN}/X.kt`, '@Ignore\nclass X\n'),
  ];
  assert.deepEqual(measureIgnoredTests(sources), { [`${CORE_TEST}/A.kt`]: 2 });
  assert.deepEqual(measureBaselines([analyzeKotlinFile(`${CORE_MAIN}/L.kt`, 'class L\n')])['concept-7.json'], {
    'untested-files': [`${CORE_MAIN}/L.kt`],
    'ignored-tests': {},
  });
});

test('concept 7 : compteurs gelés par fichier : plafond tenu, entrée nouvelle refusée (plafond 0), baisse à signaler', () => {
  assert.deepEqual(findKtCeilingProblems({ 'a.kt': 2 }, { 'a.kt': 2 }), []);
  assert.deepEqual(findKtCeilingProblems({ 'a.kt': 2 }, { 'a.kt': 3, 'b.kt': 1 }), ['+ a.kt : 3, plafond 2', '+ b.kt : 1, plafond 0']);
  assert.deepEqual(findKtCeilingProblems({ 'a.kt': 2 }, { 'a.kt': 1 }), [
    '- a.kt : mesuré 1, plafond 2 (baisser la baseline : node scripts/arch/kt/update-baselines.mjs)',
  ]);
  assert.deepEqual(findKtCeilingProblems({}, { toString: 1 }), ['+ toString : 1, plafond 0']);
});

test('concept 8 : pyramide Kotlin : core et tests de fonctions pures sont unitaires, Compose UI ou fenêtre sont d’intégration, smoke = e2e', () => {
  const sources = [
    analyzeKotlinFile(`${CORE_TEST}/ATest.kt`, '@Test fun a() {}\n'),
    analyzeKotlinFile(`${CORE_TEST}/Helper.kt`, 'fun help() = 1\n'),
    analyzeKotlinFile(`${PLAYER_TEST}/MpvTest.kt`, '@Test fun p() {}\n'),
    analyzeKotlinFile(`${UI_TEST}/RenderTest.kt`, 'import androidx.compose.ui.test.runDesktopComposeUiTest\n@Test fun r() {}\n'),
    analyzeKotlinFile(`${UI_TEST}/LogicTest.kt`, 'import androidx.compose.ui.unit.dp\n@Test fun l() {}\n'),
    analyzeKotlinFile(SMOKE_FILE, 'fun smoke() {}\n'),
  ];
  assert.deepEqual(measurePyramid(sources), { unit: 3, integration: 1, e2e: 1 });
  assert.deepEqual(measurePyramid(sources.filter((s) => s.path !== SMOKE_FILE)), { unit: 3, integration: 1, e2e: 0 });
});

test('concept 8 : planchers (floors) : ne peuvent que monter', () => {
  const map = (o) => new Map(Object.entries(o));
  const before = map({ 'concept-8.json': { floors: { unit: 21, integration: 6, e2e: 1 } } });
  assert.deepEqual(findKtBaselinesLoosening(before, map({ 'concept-8.json': { floors: { unit: 22, integration: 6, e2e: 1 } } })), []);
  assert.deepEqual(findKtBaselinesLoosening(before, map({ 'concept-8.json': { floors: { unit: 21, integration: 6, e2e: 0 } } })), [
    'concept-8.json: floors: e2e 1 -> 0',
  ]);
});

test('findKtBaselinesLoosening, format imbriqué (concept 2) : entrée ajoutée refusée, entrée retirée acceptée', () => {
  const map = (o) => new Map(Object.entries(o));
  const before = map({ 'concept-2.json': { 'a.kt#f': { parametres: 5, complexite: 20 }, 'b.kt': { lignes: 900 } } });
  assert.deepEqual(findKtBaselinesLoosening(before, map({ 'concept-2.json': { 'a.kt#f': { parametres: 5, complexite: 20 } } })), []);
  assert.deepEqual(findKtBaselinesLoosening(before, map({ 'concept-2.json': {} })), []);
  assert.deepEqual(
    findKtBaselinesLoosening(before, map({ 'concept-2.json': { 'a.kt#f': { parametres: 5, complexite: 20 }, 'b.kt': { lignes: 900 }, 'c.kt#g': { parametres: 6 } } })),
    ['concept-2.json: c.kt#g: entrée ajoutée'],
  );
});

test('findKtBaselinesLoosening, format imbriqué (concept 2) : métrique qui monte ou apparaît refusée, qui baisse ou disparaît acceptée', () => {
  const map = (o) => new Map(Object.entries(o));
  const before = map({ 'concept-2.json': { 'a.kt#f': { parametres: 5, complexite: 20 } } });
  assert.deepEqual(findKtBaselinesLoosening(before, map({ 'concept-2.json': { 'a.kt#f': { parametres: 4, complexite: 19 } } })), []);
  assert.deepEqual(findKtBaselinesLoosening(before, map({ 'concept-2.json': { 'a.kt#f': { parametres: 5 } } })), []);
  assert.deepEqual(findKtBaselinesLoosening(before, map({ 'concept-2.json': { 'a.kt#f': { parametres: 6, complexite: 20 } } })), [
    'concept-2.json: a.kt#f: parametres 5 -> 6',
  ]);
  assert.deepEqual(findKtBaselinesLoosening(before, map({ 'concept-2.json': { 'a.kt#f': { parametres: 5, complexite: 20, lignes: 90 } } })), [
    'concept-2.json: a.kt#f: + lignes',
  ]);
});

test('findKtBaselinesLoosening, format imbriqué (concept 3) : compteurs par fichier, entrée ajoutée refusée, compteur qui baisse accepté', () => {
  const map = (o) => new Map(Object.entries(o));
  const before = map({ 'concept-3.json': { 'x.kt': { any: 1, cast: 2 } } });
  assert.deepEqual(findKtBaselinesLoosening(before, map({ 'concept-3.json': { 'x.kt': { any: 1, cast: 1 } } })), []);
  assert.deepEqual(findKtBaselinesLoosening(before, map({ 'concept-3.json': {} })), []);
  assert.deepEqual(findKtBaselinesLoosening(before, map({ 'concept-3.json': { 'x.kt': { any: 1, cast: 3 }, 'y.kt': { bang: 1 } } })), [
    'concept-3.json: x.kt: cast 2 -> 3',
    'concept-3.json: y.kt: entrée ajoutée',
  ]);
});

test('findKtBaselinesLoosening, planchers de mutation (concept 9) : ne peuvent que monter ; tableau sans-propriétés ne perd que des entrées', () => {
  const map = (o) => new Map(Object.entries(o));
  const before = map({ 'concept-9.json': { 'mutation-floors': { 'a.kt': 13, 'b.kt': 20 }, 'without-properties': ['x'] } });
  assert.deepEqual(findKtBaselinesLoosening(before, map({ 'concept-9.json': { 'mutation-floors': { 'a.kt': 14, 'b.kt': 20 }, 'without-properties': [] } })), []);
  assert.deepEqual(findKtBaselinesLoosening(before, map({ 'concept-9.json': { 'mutation-floors': { 'a.kt': 12 }, 'without-properties': ['x', 'y'] } })), [
    'concept-9.json: mutation-floors: - b.kt',
    'concept-9.json: mutation-floors: a.kt 13 -> 12',
    'concept-9.json: without-properties: + y',
  ]);
});

test('findKtBaselinesLoosening, formats à clés (concept 4, 6, 7) : tableau qui perd OK, entrée ajoutée refusée, compteur qui monte refusé', () => {
  const map = (o) => new Map(Object.entries(o));
  const before = map({
    'concept-4.json': { 'hexa-core-infra-outside-adapters': ['a.kt :: io.ktor'] },
    'concept-6.json': { 'cqrs-queries-that-write': ['m.kt :: load'] },
    'concept-7.json': { 'untested-files': ['u.kt'], 'ignored-tests': { 't.kt': 2 } },
  });
  assert.deepEqual(
    findKtBaselinesLoosening(
      before,
      map({
        'concept-4.json': { 'hexa-core-infra-outside-adapters': [] },
        'concept-6.json': { 'cqrs-queries-that-write': [] },
        'concept-7.json': { 'untested-files': [], 'ignored-tests': { 't.kt': 1 } },
      }),
    ),
    [],
  );
  assert.deepEqual(
    findKtBaselinesLoosening(
      before,
      map({
        'concept-4.json': { 'hexa-core-infra-outside-adapters': ['a.kt :: io.ktor', 'b.kt :: java.io'] },
        'concept-6.json': { 'cqrs-queries-that-write': ['m.kt :: load', 'n.kt :: get'] },
        'concept-7.json': { 'untested-files': ['u.kt'], 'ignored-tests': { 't.kt': 3, 'v.kt': 1 } },
      }),
    ),
    [
      'concept-4.json: hexa-core-infra-outside-adapters: + b.kt :: java.io',
      'concept-6.json: cqrs-queries-that-write: + n.kt :: get',
      'concept-7.json: ignored-tests: + v.kt',
      'concept-7.json: ignored-tests: t.kt 2 -> 3',
    ],
  );
});

test('findKtBaselinesLoosening, renommage (git mv) : clés et chemins de la base suivent le nouveau nom, format imbriqué et tableaux', () => {
  const map = (o) => new Map(Object.entries(o));
  const renames = new Map([['apps/native/old/A.kt', 'apps/native/new/A.kt']]);
  const before = map({
    'concept-2.json': { 'apps/native/old/A.kt#f': { parametres: 5 } },
    'concept-5.json': { 'coeur-pur-violations': { 'apps/native/old/A.kt :: println': 2 } },
    'concept-6.json': { 'cqrs-queries-that-write': ['apps/native/old/A.kt :: get'] },
  });
  const moved = map({
    'concept-2.json': { 'apps/native/new/A.kt#f': { parametres: 5 } },
    'concept-5.json': { 'coeur-pur-violations': { 'apps/native/new/A.kt :: println': 2 } },
    'concept-6.json': { 'cqrs-queries-that-write': ['apps/native/new/A.kt :: get'] },
  });
  assert.deepEqual(findKtBaselinesLoosening(before, moved, renames), []);
  // Sans renommage, le fichier déplacé compte comme dette ajoutée.
  assert.deepEqual(findKtBaselinesLoosening(before, moved), [
    'concept-2.json: apps/native/new/A.kt#f: entrée ajoutée',
    'concept-5.json: coeur-pur-violations: + apps/native/new/A.kt :: println',
    'concept-6.json: cqrs-queries-that-write: + apps/native/new/A.kt :: get',
  ]);
  // Une hausse après renommage reste refusée.
  const hausse = map({ ...Object.fromEntries(moved), 'concept-2.json': { 'apps/native/new/A.kt#f': { parametres: 6 } } });
  assert.deepEqual(findKtBaselinesLoosening(before, hausse, renames), ['concept-2.json: apps/native/new/A.kt#f: parametres 5 -> 6']);
});

test('findKtBaselinesLoosening, format imbriqué avec le chemin complet que rend listKtBaselinesAt', () => {
  const file = 'scripts/arch/kt/baselines/concept-2.json';
  const map = (o) => new Map([[file, o]]);
  const before = map({ 'a.kt#f': { parametres: 5 }, 'b.kt#g': { complexite: 20 } });
  // Retrait d'une entrée corrigée : accepté.
  assert.deepEqual(findKtBaselinesLoosening(before, map({ 'a.kt#f': { parametres: 5 } })), []);
  // Ajout d'une entrée : refusé.
  assert.deepEqual(
    findKtBaselinesLoosening(before, map({ 'a.kt#f': { parametres: 5 }, 'b.kt#g': { complexite: 20 }, 'c.kt#h': { parametres: 9 } })),
    [`${file}: c.kt#h: entrée ajoutée`],
  );
});