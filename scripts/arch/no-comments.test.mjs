import assert from 'node:assert/strict';
import test from 'node:test';

import { findComments, languageOf, stripComments } from './comment-scanners.mjs';

const texts = (src, file) => findComments(src, file).map((c) => c.text);

test('TypeScript : tous les commentaires sont vus, jamais les chaînes, gabarits ni regex', () => {
  const src = [
    "const url = 'https://exemple.fr'; // fin de ligne",
    'const g = `/* gabarit */ ${1 /* dedans */}`;',
    'const r = /\\/\\*x\\/\\//g;',
    '/** JSDoc */',
    'export const x = 1;',
  ].join('\n');
  assert.deepEqual(texts(src, 'a.ts'), ['// fin de ligne', '/* dedans */', '/** JSDoc */']);
  assert.equal(stripComments(src, 'a.ts'), ["const url = 'https://exemple.fr';", 'const g = `/* gabarit */ ${1}`;', 'const r = /\\/\\*x\\/\\//g;', 'export const x = 1;'].join('\n'));
});

test('TypeScript : les directives d’outils passent, leur texte libre non', () => {
  for (const ok of ['// eslint-disable-next-line a/b, c-d', '/* eslint-disable @typescript-eslint/no-explicit-any */', '// @vitest-environment jsdom', '// @ts-expect-error', '/* @vite-ignore */']) {
    assert.deepEqual(texts(`${ok}\nf();`, 'a.ts'), [], ok);
  }
  assert.equal(stripComments('f(); // eslint-disable-line a/b -- raison\n', 'a.ts'), 'f(); // eslint-disable-line a/b\n');
  assert.equal(stripComments('/* eslint-disable a/b -- raison */\nf();\n', 'a.ts'), '/* eslint-disable a/b */\nf();\n');
  assert.equal(stripComments('#!/usr/bin/env node\n// note\nf();\n', 'a.mjs'), '#!/usr/bin/env node\nf();\n');
});

test('retrait : aucune ligne vide orpheline, le retour à la ligne d’un bloc est gardé', () => {
  assert.equal(stripComments('// tête\n\nf();\n\n// milieu\n\ng();\n', 'a.ts'), 'f();\n\ng();\n');
  assert.equal(stripComments('if (a) {\n  // rien\n}\n', 'a.ts'), 'if (a) {\n}\n');
  assert.equal(stripComments('const a = b /* x\n y */\nconst c = 1\n', 'a.ts'), 'const a = b\nconst c = 1\n');
  assert.equal(stripComments('try { f(); } catch { /* rien */ }\n', 'a.ts'), 'try { f(); } catch {}\n');
  assert.equal(stripComments("const nul = '\u0000'; // nul\n", 'a.ts'), "const nul = '\u0000';\n");
});

test('CSS et HTML, scripts et styles compris', () => {
  assert.deepEqual(texts('a{content:"/* non */";background:url(//x/*.png)} /* oui */', 'a.css'), ['/* oui */']);
  const html = '<!-- un --><style>a{} /* deux */</style><script>f(); // trois\n</script><script type="application/json">{"a":"// non"}</script>';
  assert.deepEqual(texts(html, 'a.html'), ['<!-- un -->', '/* deux */', '// trois']);
});

test('Rust, Kotlin et GLSL', () => {
  assert.deepEqual(texts('let a = r#"// non "x""#; let c = \'"\'; fn f<\'a>() {} /* a /* b */ c */ // oui', 'a.rs'), ['/* a /* b */ c */', '// oui']);
  assert.deepEqual(texts('val a = "${ "// non" }"; val b = """/* non */"""; // oui', 'a.kt'), ['// oui']);
  assert.deepEqual(texts('//!HOOK LUMA\n// oui\n', 'a.glsl'), ['// oui']);
});

test('shell, YAML, Python, TOML et Dockerfile', () => {
  assert.deepEqual(texts('#!/bin/sh\necho "# non" $# ${a#b} # oui\ncat <<EOF\n# non\nEOF\n', 'a.sh'), ['# oui']);
  const yaml = 'a: "x # non"\nb: x#non # oui\nsteps:\n  - uses: x/y@0123456789012345678901234567890123456789 # v1.2.3\n  - run: |\n      # aussi\n      echo "# non"\n  - with:\n      body: |\n        # non\n';
  assert.deepEqual(texts(yaml, 'a.yml'), ['# oui', '# aussi']);
  assert.deepEqual(texts('a = "# non"  # oui\nimport x  # noqa: E402\nb = """\n# non\n"""\n', 'a.py'), ['# oui']);
  assert.deepEqual(texts('a = "# non" # oui\n', 'a.toml'), ['# oui']);
  assert.deepEqual(texts('# oui\nRUN echo "# non"\n', 'Dockerfile'), ['# oui']);
});

test('hors périmètre : code archivé, code tiers et documents', () => {
  for (const f of ['apps/native/a.kt', 'apps/web/src/player/picture/shaders/anime4k/a.glsl', 'README.md', 'docker-compose.yml']) assert.equal(languageOf(f), null, f);
});
