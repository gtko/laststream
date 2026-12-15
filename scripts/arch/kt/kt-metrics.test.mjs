// Tests unitaires de kt-metrics.mjs sur de petits extraits Kotlin : chaque valeur attendue est calculée à la main.
import assert from 'node:assert/strict';
import test from 'node:test';

import { contractCounts, isKtTestPath, kotlinFunctions, stripKotlin } from './kt-metrics.mjs';

const one = (src) => {
  const fns = kotlinFunctions(src);
  assert.equal(fns.length, 1, `une fonction attendue, ${fns.length} trouvées`);
  return fns[0];
};

test('stripKotlin : retire commentaires imbriqués, chaînes, templates, caractères et garde positions et sauts de ligne', () => {
  const src = [
    'val a = 1 // if (x) && y',
    '/* outer /* inner if */ still comment for */',
    'val b = "if (x) { }" + """raw "quoted" if ${ "}" } end""" + "${ listOf(1).size }" + \'x\' + \'"\' + \'\\\'\'',
    'fun c() = 2',
  ].join('\n');
  const code = stripKotlin(src);
  assert.equal(code.length, src.length);
  assert.equal(code.split('\n').length, src.split('\n').length);
  assert.doesNotMatch(code, /\bif\b|\bfor\b|&&|quoted|raw|inner|size/);
  assert.match(code, /val a = 1/);
  assert.match(code, /fun c\(\) = 2/);
});

test('stripKotlin : une accolade dans une chaîne ne ferme pas le corps de la fonction', () => {
  const fns = kotlinFunctions(['fun tricky(): String {', '    val s = "}{ fun fake(a: Int, b: Int, c: Int, d: Int, e: Int) {"', '    return s', '}'].join('\n'));
  assert.deepEqual(
    fns.map((f) => [f.name, f.params, f.lines]),
    [['tricky', 0, 4]],
  );
});

test('kotlinFunctions : corps par accolades, paramètres (génériques, valeurs par défaut, types de fonction) et lignes', () => {
  const fn = one(
    [
      'class A {',
      '  fun add(a: Int, b: Map<String, Int> = mapOf("x" to 1, "y" to 2), c: (Int) -> Unit = {}): Int {',
      '    return a',
      '  }',
      '}',
    ].join('\n'),
  );
  assert.equal(fn.name, 'add');
  assert.equal(fn.params, 3);
  assert.equal(fn.lines, 3);
  assert.equal(fn.line, 2);
  assert.equal(fn.isPublic, true);
  assert.equal(fn.complexity, 1);
});

test('kotlinFunctions : corps en expression sur plusieurs lignes (?. et ?: en début de ligne prolongent)', () => {
  const fns = kotlinFunctions(['fun title(x: String?): String = x', '    ?.trim()', '    ?: "none"', 'fun next() = 1'].join('\n'));
  assert.deepEqual(
    fns.map((f) => [f.name, f.lines]),
    [
      ['title', 3],
      ['next', 1],
    ],
  );
});

test('kotlinFunctions : @Composable (annotation complète aussi), suspend, visibilité, virgule finale', () => {
  const row = one(
    ['@Composable', 'private fun Row(', '    modifier: Modifier,', '    title: String,', '    onClick: () -> Unit,', '    enabled: Boolean,', '    selected: Boolean,', ') { }'].join('\n'),
  );
  assert.equal(row.composable, true);
  assert.equal(row.isPublic, false);
  assert.equal(row.params, 5);

  const qualified = one('@androidx.compose.runtime.Composable\nfun Logo(a: Int) {}');
  assert.equal(qualified.composable, true);

  const suspended = one('suspend fun load(a: Int, b: Int) = a + b');
  assert.equal(suspended.composable, false);
  assert.equal(suspended.isPublic, true);
  assert.equal(suspended.params, 2);
});

test('kotlinFunctions : exclut fun anonyme et fun interface, déclaration abstraite compte une ligne sans corps', () => {
  const fns = kotlinFunctions(['val f = fun(x: Int): Int { return x }', 'fun interface Runner { fun run(a: Int, b: Int): Int }'].join('\n'));
  assert.deepEqual(
    fns.map((f) => [f.name, f.params, f.lines, f.complexity]),
    [['run', 2, 1, 1]],
  );
});

test('kotlinFunctions : complexité (if, else if, &&, ||, ?:, when hors else, ?.let ne compte pas)', () => {
  const fn = one(
    [
      'fun score(a: Int, b: Int?): Int {',
      '    if (a > 0 && b != null) return 1',
      '    else if (a < 0 || a == 9) return 2',
      '    val c = b?.let { it + 1 } ?: 0',
      '    when (a) {',
      '        1 -> "a"',
      '        2, 3 -> "b"',
      '        else -> "c"',
      '    }',
      '    val f: (Int) -> Int = { x -> x }',
      '    return c',
      '}',
    ].join('\n'),
  );
  assert.equal(fn.complexity, 8);
});

test('kotlinFunctions : boucles, catch et lambdas exclues du compte de when', () => {
  const fn = one(
    [
      'fun loops(xs: List<Int>, k: Int): Int {',
      '    for (i in xs) { }',
      '    while (k > 0) { }',
      '    try { } catch (e: Exception) { }',
      '    return when (k) {',
      '        1 -> xs.map { y -> y }.size',
      '        else -> 0',
      '    }',
      '}',
    ].join('\n'),
  );
  // 1 + for + while + catch + une branche de when ; la flèche de la lambda y -> ne compte pas.
  assert.equal(fn.complexity, 5);
});

test('kotlinFunctions : une fonction locale ne gonfle pas la complexité de sa fonction englobante', () => {
  const fns = kotlinFunctions(
    [
      'fun outer(a: Int): Int {',
      '    fun inner(b: Int): Int {',
      '        if (b > 0) return 1',
      '        return 0',
      '    }',
      '    return inner(a)',
      '}',
    ].join('\n'),
  );
  const byName = Object.fromEntries(fns.map((f) => [f.name, f]));
  assert.equal(byName.outer.complexity, 1);
  assert.equal(byName.outer.lines, 7);
  assert.equal(byName.inner.complexity, 2);
  assert.equal(byName.inner.lines, 4);
});

test('kotlinFunctions : génériques imbriqués dans les paramètres (>>) ne cassent pas le compte', () => {
  const fn = one('fun g(a: Map<String, List<Int>>, b: Int, vararg c: Int) = 0');
  assert.equal(fn.params, 3);
});

test('contractCounts : !!, as (pas as?, pas alias d\'import), @Suppress, lateinit var, Any dans signatures publiques', () => {
  const src = [
    'import a.b.Foo as Bar',
    'class X {',
    '    private val m: Map<String, Any> = mapOf()',
    '    lateinit var repo: Repo',
    '    fun a(v: Any?): Int = v!!.hashCode()',
    '    private fun p(v: Any): Int = 0',
    '    fun <T : Any> g(x: T): T = x',
    '    fun h(x: Int) = x as? Int ?: 0',
    '    fun k(x: Any) = x as String',
    '    @Suppress("UNCHECKED_CAST") fun u() = 0',
    '}',
  ].join('\n');
  assert.deepEqual(contractCounts(src, 'core'), { bang: 1, cast: 1, suppress: 1, lateinit: 1, any: 2 });
  assert.equal(contractCounts(src, 'ui').lateinit, 0);
});

test('contractCounts : ignore le code dans commentaires et chaînes', () => {
  const src = ['// x!! as Y', '/* @Suppress("a") */', 'val s = "a!! as b"', 'val t = """lateinit var z"""'].join('\n');
  assert.deepEqual(contractCounts(src, 'core'), { bang: 0, cast: 0, suppress: 0, lateinit: 0, any: 0 });
});

test('isKtTestPath : source sets de test exclus, sources principales conservées', () => {
  assert.equal(isKtTestPath('apps/native/core/src/commonTest/kotlin/A.kt'), true);
  assert.equal(isKtTestPath('apps/native/player/src/androidHostTest/kotlin/A.kt'), true);
  assert.equal(isKtTestPath('apps/native/ui/src/commonMain/kotlin/A.kt'), false);
  assert.equal(isKtTestPath('apps/native/desktopApp/src/jvmMain/kotlin/A.kt'), false);
});
