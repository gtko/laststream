import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const SRC = fileURLToPath(new URL('../../apps/web/src/', import.meta.url));

const cssFiles = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
  e.isDirectory() ? cssFiles(join(dir, e.name)) : e.name.endsWith('.css') ? [join(dir, e.name)] : []);

function splitTop(text, separators) {
  const out = [];
  let depth = 0;
  let quote = '';
  let part = '';
  for (const c of text) {
    if (quote) { part += c; if (c === quote) quote = ''; continue; }
    if (c === '"' || c === "'") quote = c;
    if ('(['.includes(c)) depth++;
    if (')]'.includes(c)) depth--;
    if (!depth && separators.includes(c)) { out.push(part, c); part = ''; } else part += c;
  }
  out.push(part);
  return out;
}

const anchored = (compound) => /[.#[]/.test(compound.replace(/:not\([^)]*\)/g, '').replace(/\[type\b[^\]]*\]/g, ''));

export function looseSiblings(css) {
  const clean = css.replace(/\/\*[\s\S]*?\*\//g, '').replace(/url\([^)]*\)/g, 'url()');
  const found = [];
  for (const [, prelude] of clean.matchAll(/([^{};]+)\{/g)) {
    if (prelude.trim().startsWith('@')) continue;
    for (const selector of splitTop(prelude, ',').filter((_, i) => i % 2 === 0)) {
      const parts = splitTop(selector, '+~');
      for (let i = 1; i < parts.length; i += 2) {
        const left = splitTop(parts[i - 1].trim(), ' >\n').at(-1);
        if (!anchored(left)) { found.push(selector.trim()); break; }
      }
    }
  }
  return found;
}

test('le détecteur distingue un voisin précis d’un voisin vague', () => {
  assert.deepEqual(looseSiblings('.a > div + div, .a > .b + div { color: red } .x input:checked + span {} .x input[name]:checked + span {}'),
    ['.a > div + div', '.x input:checked + span']);
  assert.deepEqual(looseSiblings('.x input[type="radio"] + span {}'), ['.x input[type="radio"] + span']);
  assert.deepEqual(looseSiblings('@media (width > 3px) { li:not(.a) + li { top: 0 } }'), ['li:not(.a) + li']);
});

test('aucune règle CSS ne force le recalcul de tous les voisins à chaque ajout dans la page', () => {
  const bad = cssFiles(SRC).flatMap((f) => looseSiblings(readFileSync(f, 'utf8')).map((s) => relative(SRC, f) + ' : ' + s));
  assert.deepEqual(bad, [], 'donner une classe ou un attribut rare (pas « type ») à l’élément de gauche de « + » et « ~ »');
});
