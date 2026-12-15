import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const DEFAULT_IGNORE_DIRS = new Set(['node_modules', 'dist', 'build', '.git', '.astro', 'coverage', '.stryker-tmp', 'reports']);

/**
 * Recursively walks `rootDir` and returns sorted POSIX-relative paths (relative to `repoRoot`).
 * @param {string} repoRoot
 * @param {string} relDir
 * @param {{ extensions?: string[], ignoreDirs?: Set<string> }} [options]
 * @returns {string[]}
 */
export function walkFiles(repoRoot, relDir, options = {}) {
  const { extensions, ignoreDirs = DEFAULT_IGNORE_DIRS } = options;
  const startDir = path.join(repoRoot, relDir);
  const out = [];

  if (!fs.existsSync(startDir)) return out;

  /** @param {string} dir */
  function visit(dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (ignoreDirs.has(entry.name)) continue;
        visit(full);
      } else if (entry.isFile()) {
        if (!extensions || extensions.some((ext) => entry.name.endsWith(ext))) {
          out.push(path.relative(repoRoot, full).replace(/\\/g, '/'));
        }
      }
    }
  }

  visit(startDir);
  return out.sort();
}

/**
 * Strips `//` and `/* *\/` comments from JS/TS source while preserving string/template literals and newlines.
 * Linear time O(n).
 * @param {string} src
 * @returns {string}
 */
export function stripJsComments(src) {
  const parts = [];
  let i = 0;
  let chunkStart = 0;
  const n = src.length;

  while (i < n) {
    const c = src.charCodeAt(i);

    if (c === 47 /* / */) {
      const next = src.charCodeAt(i + 1);
      if (next === 47 /* / */) {
        if (i > chunkStart) parts.push(src.slice(chunkStart, i));
        i += 2;
        while (i < n && src.charCodeAt(i) !== 10 /* \n */) i++;
        chunkStart = i;
        continue;
      }
      if (next === 42 /* * */) {
        if (i > chunkStart) parts.push(src.slice(chunkStart, i));
        i += 2;
        let newlines = '';
        while (i < n && !(src.charCodeAt(i) === 42 && src.charCodeAt(i + 1) === 47)) {
          if (src.charCodeAt(i) === 10) newlines += '\n';
          i++;
        }
        if (newlines) parts.push(newlines);
        i += 2;
        chunkStart = i;
        continue;
      }
    }

    if (c === 34 /* " */ || c === 39 /* ' */ || c === 96 /* ` */) {
      const quote = c;
      i++;
      while (i < n) {
        const ch = src.charCodeAt(i);
        if (ch === 92 /* \ */) {
          i += 2;
          continue;
        }
        i++;
        if (ch === quote) break;
      }
      continue;
    }

    i++;
  }

  if (chunkStart === 0) return src;
  if (chunkStart < n) parts.push(src.slice(chunkStart));
  return parts.join('');
}

/**
 * Replaces JS/TS comments and string/template literal contents with empty strings (preserving newlines).
 * Useful for identifier checks like `process.env` so neither comments nor strings trigger false positives.
 * @param {string} src
 * @returns {string}
 */
export function stripJsCommentsAndStrings(src) {
  const parts = [];
  let i = 0;
  let chunkStart = 0;
  const n = src.length;

  while (i < n) {
    const c = src.charCodeAt(i);

    if (c === 47 /* / */) {
      const next = src.charCodeAt(i + 1);
      if (next === 47 /* / */) {
        if (i > chunkStart) parts.push(src.slice(chunkStart, i));
        i += 2;
        while (i < n && src.charCodeAt(i) !== 10) i++;
        chunkStart = i;
        continue;
      }
      if (next === 42 /* * */) {
        if (i > chunkStart) parts.push(src.slice(chunkStart, i));
        i += 2;
        let newlines = '';
        while (i < n && !(src.charCodeAt(i) === 42 && src.charCodeAt(i + 1) === 47)) {
          if (src.charCodeAt(i) === 10) newlines += '\n';
          i++;
        }
        if (newlines) parts.push(newlines);
        i += 2;
        chunkStart = i;
        continue;
      }
    }

    if (c === 34 /* " */ || c === 39 /* ' */ || c === 96 /* ` */) {
      const quote = c;
      if (i > chunkStart) parts.push(src.slice(chunkStart, i));
      parts.push(src[i]);
      i++;
      let newlines = '';
      while (i < n) {
        const ch = src.charCodeAt(i);
        if (ch === 92 /* \ */) {
          i += 2;
          continue;
        }
        if (ch === 10) newlines += '\n';
        i++;
        if (ch === quote) break;
      }
      if (newlines) parts.push(newlines);
      parts.push(String.fromCharCode(quote));
      chunkStart = i;
      continue;
    }

    i++;
  }

  if (chunkStart === 0) return src;
  if (chunkStart < n) parts.push(src.slice(chunkStart));
  return parts.join('');
}

/**
 * Exact ratchet check: fails if ANY new violation appears OR if ANY baseline entry no longer
 * reproduces (forcing the baseline to be tightened as tech debt is paid down).
 * @param {{ label: string, actual: Iterable<string>, baseline: Iterable<string> }} params
 * @returns {{ ok: boolean, unexpected: string[], stale: string[] }}
 */
export function evaluateRatchet({ actual, baseline }) {
  const actualSet = new Set(actual);
  const baselineSet = new Set(baseline);

  const unexpected = [...actualSet].filter((x) => !baselineSet.has(x)).sort();
  const stale = [...baselineSet].filter((x) => !actualSet.has(x)).sort();

  return {
    ok: unexpected.length === 0 && stale.length === 0,
    unexpected,
    stale,
  };
}

/**
 * Asserts exact ratchet equality with actionable diagnostics.
 * @param {{ label: string, actual: Iterable<string>, baseline: Iterable<string> }} params
 */
export function assertExactRatchet({ label, actual, baseline }) {
  const { ok, unexpected, stale } = evaluateRatchet({ actual, baseline });
  if (ok) return;

  const lines = [`Ratchet violation for "${label}":`];
  if (unexpected.length > 0) {
    lines.push(`  NEW violation(s) not in baseline (${unexpected.length}):`);
    for (const item of unexpected) lines.push(`    + ${item}`);
  }
  if (stale.length > 0) {
    lines.push(`  STALE baseline entr(y|ies) no longer violated — shrink the ratchet (${stale.length}):`);
    for (const item of stale) lines.push(`    - ${item}`);
  }
  assert.fail(lines.join('\n'));
}

/**
 * Detects `process.env` references in executable JS/TS code (ignoring comments and string literals).
 * @param {string} src
 * @returns {boolean}
 */
export function hasProcessEnvUsage(src) {
  const code = stripJsCommentsAndStrings(src);
  return /\bprocess\s*\.\s*env\b/.test(code);
}

/**
 * Extracts all static ES module import/export specifiers from JS/TS source in linear time.
 * Captures:
 *   - `import 'spec'`
 *   - `import ... from 'spec'` (including multiline and `import type`)
 *   - `export ... from 'spec'` (including `export * from` and `export type`)
 * Ignores comments, string contents outside import/export clauses, and dynamic `import('spec')`.
 * @param {string} src
 * @returns {string[]}
 */
export function extractStaticImports(src) {
  const code = stripJsComments(src);
  const specs = [];
  const n = code.length;
  let i = 0;

  /** @param {number} idx */
  function isIdentChar(idx) {
    if (idx < 0 || idx >= n) return false;
    const ch = code.charCodeAt(idx);
    return (
      (ch >= 65 && ch <= 90) ||
      (ch >= 97 && ch <= 122) ||
      (ch >= 48 && ch <= 57) ||
      ch === 95 ||
      ch === 36
    );
  }

  function skipWs() {
    while (i < n && /\s/.test(code[i])) i++;
  }

  function readString() {
    const q = code[i];
    if (q !== "'" && q !== '"') return null;
    i++;
    let val = '';
    while (i < n) {
      if (code[i] === '\\') {
        val += code[i + 1] ?? '';
        i += 2;
        continue;
      }
      if (code[i] === q) {
        i++;
        return val;
      }
      val += code[i];
      i++;
    }
    return null;
  }

  function skipString(q) {
    i++;
    while (i < n) {
      if (code[i] === '\\') {
        i += 2;
        continue;
      }
      if (code[i] === q) {
        i++;
        return;
      }
      i++;
    }
  }

  while (i < n) {
    const ch = code[i];
    if (ch === "'" || ch === '"' || ch === '`') {
      skipString(ch);
      continue;
    }

    const isImport =
      code.startsWith('import', i) && !isIdentChar(i - 1) && !isIdentChar(i + 6);
    const isExport =
      code.startsWith('export', i) && !isIdentChar(i - 1) && !isIdentChar(i + 6);

    if (!isImport && !isExport) {
      i++;
      continue;
    }

    // Check preceding non-whitespace character: avoid property access like `foo.import`
    let prev = i - 1;
    while (prev >= 0 && /\s/.test(code[prev])) prev--;
    if (prev >= 0 && code[prev] === '.') {
      i += 6;
      continue;
    }

    i += 6;
    skipWs();

    // Dynamic `import(...)` or `import.meta`
    if (isImport && (code[i] === '(' || code[i] === '.')) {
      continue;
    }

    // Side-effect `import 'spec'`
    if (isImport && (code[i] === "'" || code[i] === '"')) {
      const spec = readString();
      if (spec !== null) specs.push(spec);
      continue;
    }

    // Scan forward within this import/export statement for `from 'spec'`
    // Stop at `;` or top-level statement-breaking tokens (`=` for export const/let/var, `function`, `class`, `interface`, etc.)
    let braceDepth = 0;
    while (i < n) {
      const c = code[i];
      if (c === '{') {
        braceDepth++;
        i++;
        continue;
      }
      if (c === '}') {
        if (braceDepth > 0) braceDepth--;
        i++;
        continue;
      }
      if (braceDepth === 0) {
        if (c === ';') {
          i++;
          break;
        }
        if (c === '=' || c === '(') {
          break;
        }
        if (code.startsWith('from', i) && !isIdentChar(i - 1) && !isIdentChar(i + 4)) {
          i += 4;
          skipWs();
          if (code[i] === "'" || code[i] === '"') {
            const spec = readString();
            if (spec !== null) specs.push(spec);
          }
          break;
        }
        // `export default ...`, `export const ...`, `export function ...`, `export class ...` (no `from`)
        if (
          isExport &&
          (code.startsWith('const', i) ||
            code.startsWith('let', i) ||
            code.startsWith('var', i) ||
            code.startsWith('function', i) ||
            code.startsWith('async', i) ||
            code.startsWith('class', i) ||
            code.startsWith('default', i) ||
            code.startsWith('interface', i) ||
            code.startsWith('enum', i)) &&
          !isIdentChar(i - 1)
        ) {
          break;
        }
      }
      if (c === "'" || c === '"' || c === '`') {
        skipString(c);
        continue;
      }
      i++;
    }
  }

  return specs;
}

/**
 * Finds imports of forbidden Node built-in modules (static import/export, dynamic `import()`, or `require()`).
 * Matches both `node:<mod>` and bare `<mod>`.
 * @param {string} src
 * @param {string[]} forbiddenModules e.g. ['fs', 'fs/promises', 'child_process', 'http']
 * @returns {string[]} sorted unique matched module specifiers
 */
export function findForbiddenNodeImports(src, forbiddenModules) {
  const code = stripJsComments(src);
  const allowedSet = new Set(forbiddenModules);
  const hits = new Set();

  /** @param {string} spec */
  function check(spec) {
    const bare = spec.startsWith('node:') ? spec.slice(5) : spec;
    if (allowedSet.has(bare)) hits.add(spec);
  }

  for (const spec of extractStaticImports(code)) {
    check(spec);
  }

  const dynRe = /\b(?:import|require)\s*\(\s*['"]([^'"]+)['"]\s*\)/g;
  for (const m of code.matchAll(dynRe)) {
    check(m[1]);
  }

  return [...hits].sort();
}

/**
 * Resolves a relative specifier from `fromFile` against `existingFilesSet` (POSIX paths).
 * @param {string} fromFile
 * @param {string} specifier
 * @param {Set<string>} existingFilesSet
 * @returns {string | null}
 */
export function resolveRelativeImport(fromFile, specifier, existingFilesSet) {
  if (!specifier.startsWith('.')) return null;
  const base = path.posix.normalize(path.posix.join(path.posix.dirname(fromFile), specifier));
  const candidates = [
    base,
    base.replace(/\.(js|mjs|jsx)$/, '.ts'),
    base.replace(/\.(js|mjs|jsx)$/, '.tsx'),
    `${base}.ts`,
    `${base}.tsx`,
    `${base}.js`,
    `${base}.jsx`,
    `${base}/index.ts`,
    `${base}/index.tsx`,
    `${base}/index.js`,
    `${base}/index.jsx`,
  ];
  for (const candidate of candidates) {
    if (existingFilesSet.has(candidate)) return candidate;
  }
  return null;
}

/**
 * Tarjan's strongly connected components algorithm.
 * Returns all SCCs with at least 2 nodes (cycles), each sorted alphabetically,
 * and the list of SCCs sorted deterministically.
 * @param {Map<string, Iterable<string>>} adjacency
 * @returns {string[][]}
 */
export function findTarjanSCCs(adjacency) {
  let index = 0;
  /** @type {string[]} */
  const stack = [];
  const onStack = new Set();
  const indices = new Map();
  const lowlink = new Map();
  /** @type {string[][]} */
  const sccs = [];

  /** @param {string} v */
  function strongconnect(v) {
    indices.set(v, index);
    lowlink.set(v, index);
    index++;
    stack.push(v);
    onStack.add(v);

    const neighbors = adjacency.get(v);
    if (neighbors) {
      for (const w of neighbors) {
        if (!indices.has(w)) {
          strongconnect(w);
          lowlink.set(v, Math.min(lowlink.get(v), lowlink.get(w)));
        } else if (onStack.has(w)) {
          lowlink.set(v, Math.min(lowlink.get(v), indices.get(w)));
        }
      }
    }

    if (lowlink.get(v) === indices.get(v)) {
      const component = [];
      let w;
      do {
        w = stack.pop();
        onStack.delete(w);
        component.push(w);
      } while (w !== v);
      if (component.length > 1) {
        sccs.push(component.sort());
      }
    }
  }

  for (const node of [...adjacency.keys()].sort()) {
    if (!indices.has(node)) strongconnect(node);
  }

  return sccs.sort((a, b) => a[0].localeCompare(b[0]));
}

/**
 * Computes file-level Tarjan SCCs that span at least 2 distinct domains.
 * @param {Map<string, Iterable<string>>} fileGraph
 * @param {(file: string) => string} getDomain
 * @returns {Array<{ domains: string[], files: string[], signature: string }>}
 */
export function findInterDomainSCCs(fileGraph, getDomain) {
  const results = [];
  for (const files of findTarjanSCCs(fileGraph)) {
    const domains = [...new Set(files.map(getDomain))].sort();
    if (domains.length > 1) {
      results.push({
        domains,
        files,
        signature: `${domains.join(' <-> ')} :: ${files.join(', ')}`,
      });
    }
  }
  return results.sort((a, b) => a.signature.localeCompare(b.signature));
}

/**
 * Extracts literal keys (including same-file `const KEY = '...'` bindings) passed to
 * `localStorage.(getItem|setItem|removeItem)(...)`.
 * @param {string} src
 * @returns {string[]} sorted unique keys found
 */
export function extractLocalStorageKeys(src) {
  const code = stripJsComments(src);
  const constBindings = new Map();
  const constRe = /\bconst\s+([A-Za-z_$][\w$]*)\s*=\s*(['"`])([^'"`$\n]+)\2/g;
  for (const m of code.matchAll(constRe)) {
    constBindings.set(m[1], m[3]);
  }

  const keys = new Set();
  const callRe = /\blocalStorage\.(?:getItem|setItem|removeItem)\s*\(\s*([^,)\n]+)/g;
  for (const m of code.matchAll(callRe)) {
    const arg = m[1].trim();
    const lit = arg.match(/^(['"`])([^'"`$\n]+)\1$/);
    if (lit) {
      keys.add(lit[2]);
    } else if (constBindings.has(arg)) {
      keys.add(constBindings.get(arg));
    }
  }
  return [...keys].sort();
}

/**
 * Checks a GitHub Actions workflow YAML file for external `uses:` references not pinned
 * to a full 40-character lowercase hexadecimal commit SHA (`@[0-9a-f]{40}`).
 * Local actions (`./...`) are allowed.
 * @param {string} yamlSrc
 * @returns {Array<{ line: number, ref: string }>}
 */
export function findUnpinnedWorkflowActions(yamlSrc) {
  const violations = [];
  const lines = yamlSrc.split(/\r?\n/);

  lines.forEach((rawLine, idx) => {
    // Strip YAML comments outside quotes
    let line = '';
    let inSingle = false;
    let inDouble = false;
    for (let i = 0; i < rawLine.length; i++) {
      const c = rawLine[i];
      if (c === "'" && !inDouble) inSingle = !inSingle;
      else if (c === '"' && !inSingle) inDouble = !inDouble;
      else if (c === '#' && !inSingle && !inDouble && (i === 0 || /\s/.test(rawLine[i - 1]))) {
        break;
      }
      line += c;
    }

    const trimmed = line.trim();
    const match = trimmed.match(/^(?:-\s*)?uses:\s*['"]?([^'"\s]+)['"]?/);
    if (!match) return;

    const ref = match[1];
    if (ref.startsWith('./')) return;
    if (!/@[0-9a-f]{40}$/.test(ref)) {
      violations.push({ line: idx + 1, ref });
    }
  });

  return violations;
}

/**
 * Detects case-insensitive `alldebrid` or `debrid.it` strings in non-comment code.
 * @param {string} src
 * @returns {boolean}
 */
export function hasDebridReference(src) {
  const code = stripJsComments(src);
  return /alldebrid|debrid\.it/i.test(code);
}

/**
 * Strips `#` comments outside single/double quotes (for YAML, Dockerfile, shell, PowerShell).
 * @param {string} src
 * @returns {string}
 */
function stripHashComments(src) {
  return src
    .split(/\r?\n/)
    .map((rawLine) => {
      let line = '';
      let inSingle = false;
      let inDouble = false;
      for (let i = 0; i < rawLine.length; i++) {
        const c = rawLine[i];
        if (c === "'" && !inDouble) inSingle = !inSingle;
        else if (c === '"' && !inSingle) inDouble = !inDouble;
        else if (c === '#' && !inSingle && !inDouble && (i === 0 || /\s/.test(rawLine[i - 1]))) {
          break;
        }
        line += c;
      }
      return line;
    })
    .join('\n');
}

/**
 * Detects `npm ci` invocations in non-comment code (JS/TS or YAML/Dockerfile/shell).
 * @param {string} src
 * @param {{ isYaml?: boolean }} [options]
 * @returns {boolean}
 */
export function hasNpmCiUsage(src, { isYaml = false } = {}) {
  const code = isYaml ? stripHashComments(src) : stripJsComments(src);
  return /\bnpm\s+ci\b/.test(code);
}

/**
 * Counts lines the way editors do: a trailing newline does not open an extra line.
 * @param {string} src
 * @returns {number}
 */
export function countLines(src) {
  if (src.length === 0) return 0;
  const n = src.split('\n').length;
  return src.endsWith('\n') ? n - 1 : n;
}

/**
 * True when code (comments and strings already stripped) calls the network directly: `fetch(…)`, `new WebSocket(…)`,
 * `XMLHttpRequest`, `new EventSource(…)`. A method signature such as `fetch(request: Request): …` (interface of a port)
 * is a declaration, not a call, and does not count.
 * @param {string} code
 * @returns {boolean}
 */
export function hasNetworkCall(code) {
  return /(?<![.\w])fetch\s*\((?!\s*\w+\s*\??\s*:)|\bnew\s+WebSocket\s*\(|\bXMLHttpRequest\b|\bnew\s+EventSource\s*\(/.test(code);
}

/**
 * Module specifiers a test file points at: static imports/exports, literal dynamic `import('x')`,
 * and literal `vi.mock('x')` / `vi.doMock('x')` / `vi.importActual('x')`.
 * @param {string} src
 * @returns {string[]}
 */
export function extractTestTargets(src) {
  const specs = new Set(extractStaticImports(src));
  const code = stripJsComments(src);
  const re = /(?:\bimport|\bvi\.(?:mock|doMock|importActual|importMock))\s*\(\s*(['"`])([^'"`$\n]+)\1/g;
  for (const m of code.matchAll(re)) specs.add(m[2]);
  return [...specs];
}

/**
 * True when the source holds runtime code (function, arrow, class), false for type-only or constant-only modules.
 * @param {string} src
 * @returns {boolean}
 */
export function hasRuntimeLogic(src) {
  const code = stripJsCommentsAndStrings(src);
  return /\bfunction\b|=>|\bclass\b/.test(code);
}

/**
 * Rewrites the file paths of a baselines object after `git mv` (`renames`: old path -> new path), so a moved file
 * keeps its exceptions and floors under its new name instead of counting as one entry removed plus one added.
 * An entry matches when it is the old path itself or starts with it followed by a space (« chemin :: détail »).
 * @param {Record<string, unknown>} baselines
 * @param {Map<string, string>} renames
 * @returns {Record<string, unknown>}
 */
export function applyRenames(baselines, renames) {
  if (renames.size === 0) return baselines;
  const move = (item) => {
    for (const [from, to] of renames) {
      if (item === from) return to;
      if (item.startsWith(`${from} `)) return to + item.slice(from.length);
    }
    return item;
  };
  const out = {};
  for (const [key, value] of Object.entries(baselines)) {
    if (Array.isArray(value)) out[key] = value.map((v) => (typeof v === 'string' ? move(v) : v));
    else if (value !== null && typeof value === 'object') out[key] = Object.fromEntries(Object.entries(value).map(([k, v]) => [move(k), v]));
    else out[key] = value;
  }
  return out;
}

/**
 * Compares a baseline file at two revisions: a ratchet may only shrink.
 * Arrays: no new entry. Objects (entry -> ceiling): no new key and no ceiling raised. Floors (`floors`, `*-floors`):
 * no key removed and no value lowered. Keys present in `after` but absent from `before` are new ratchets: allowed.
 * `renames` (old path -> new path, from `git diff -M`) lets a moved file keep its entries under its new name.
 * @param {Record<string, string[] | Record<string, number>>} beforeRaw
 * @param {Record<string, string[] | Record<string, number>>} after
 * @param {Map<string, string>} [renames]
 * @param {Record<string, Record<string, number>>} [allowance] floors that may drop by that amount (tests removed with
 *   the code they covered, see deadCodeTestAllowance)
 * @returns {string[]} human-readable violations
 */
export function findRatchetLoosening(beforeRaw, after, renames = new Map(), allowance = {}) {
  const before = applyRenames(beforeRaw, renames);
  const out = [];
  for (const [key, prev] of Object.entries(before)) {
    if (!(key in after)) {
      out.push(`${key}: ratchet supprimé`);
      continue;
    }
    const next = after[key];
    if (key === 'floors' || key.endsWith('-floors')) {
      // Planchers (nombre minimal de tests e2e, de tests de propriétés…) : ne peuvent que monter.
      for (const [item, floor] of Object.entries(prev)) {
        if (!(item in (next ?? {}))) out.push(`${key}: - ${item}`);
        else if (next[item] < floor - (allowance[key]?.[item] ?? 0)) out.push(`${key}: ${item} ${floor} -> ${next[item]}`);
      }
      continue;
    }
    if (Array.isArray(prev)) {
      if (!Array.isArray(next)) {
        out.push(`${key}: type changé`);
        continue;
      }
      const prevSet = new Set(prev);
      for (const item of next) if (!prevSet.has(item)) out.push(`${key}: + ${item}`);
    } else {
      if (Array.isArray(next) || typeof next !== 'object' || next === null) {
        out.push(`${key}: type changé`);
        continue;
      }
      for (const [item, ceiling] of Object.entries(next)) {
        if (!(item in prev)) out.push(`${key}: + ${item}`);
        else if (ceiling > prev[item]) out.push(`${key}: ${item} ${prev[item]} -> ${ceiling}`);
      }
    }
  }
  return out.sort();
}

/**
 * Returns the text of the `{ … }` block starting at the first `{` at or after `from` (brace matching on code
 * whose comments were stripped; braces inside strings are skipped).
 * @param {string} code
 * @param {number} from
 * @returns {string | null}
 */
export function blockAfter(code, from) {
  const start = code.indexOf('{', from);
  if (start < 0) return null;
  let depth = 0;
  let quote = null;
  for (let i = start; i < code.length; i++) {
    const ch = code[i];
    if (quote) {
      if (ch === '\\') i++;
      else if (ch === quote) quote = null;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === '`') quote = ch;
    else if (ch === '{') depth++;
    else if (ch === '}' && --depth === 0) return code.slice(start, i + 1);
  }
  return null;
}

const QUERY_METHOD_RE =
  /^[ \t]*(?:(?:public|private|protected|static|async|override|readonly)\s+)*((?:get|list|find|count|has|load|read|search|is)[A-Z]\w*)\s*(?:<[^>\n]*>)?\s*\(/gm;
const WRITE_SQL_RE = /\b(INSERT\s+(OR\s+\w+\s+)?INTO|UPDATE\s+\w+\s+SET|DELETE\s+FROM|REPLACE\s+INTO)\b/i;
const THIS_COMMAND_RE = /\bthis\.(?:\w+\.)?(create|insert|update|delete|remove|save|set|put|add|record|mark|touch|upsert|write|clear|purge)[A-Z]\w*\s*\(/;
const GET_ROUTE_RE = /\b\w+\.get\(\s*['"`]\//g;
const ANY_COMMAND_RE = /\.(create|insert|update|delete|remove|save|upsert|purge|record|mark)[A-Z]\w*\s*\(/;

/**
 * CQRS check: query-named methods and GET route handlers must not write.
 * @param {string} src
 * @returns {string[]} names of offending units (`méthode getX`, `GET /path`)
 */
export function findQueriesThatWrite(src) {
  const code = stripJsComments(src);
  const out = [];
  for (const m of code.matchAll(QUERY_METHOD_RE)) {
    const body = blockAfter(code, m.index + m[0].length);
    if (body && (WRITE_SQL_RE.test(body) || THIS_COMMAND_RE.test(body))) out.push(`méthode ${m[1]}`);
  }
  for (const m of code.matchAll(GET_ROUTE_RE)) {
    const path = /['"`]([^'"`]*)/.exec(code.slice(m.index + m[0].length - 2))?.[1] ?? '?';
    const arrow = code.indexOf('=>', m.index);
    const body = arrow >= 0 ? blockAfter(code, arrow) : null;
    if (body && (WRITE_SQL_RE.test(body) || ANY_COMMAND_RE.test(body))) out.push(`GET ${path}`);
  }
  return [...new Set(out)].sort();
}

/**
 * Parses an lcov report into { file -> Map(line -> hits) } (paths kept as written in SF:).
 * @param {string} lcov
 * @returns {Map<string, Map<number, number>>}
 */
export function parseLcov(lcov) {
  const files = new Map();
  let current = null;
  for (const raw of lcov.split('\n')) {
    const line = raw.trim();
    if (line.startsWith('SF:')) {
      current = new Map();
      files.set(line.slice(3).replace(/\\/g, '/'), current);
    } else if (line.startsWith('DA:') && current) {
      const [ln, hits] = line.slice(3).split(',');
      const n = Number(ln);
      current.set(n, Math.max(current.get(n) ?? 0, Number(hits)));
    } else if (line === 'end_of_record') current = null;
  }
  return files;
}

/**
 * Added line numbers per file from a `git diff --unified=0` output.
 * @param {string} diff
 * @returns {Map<string, number[]>}
 */
export function parseAddedLines(diff) {
  const out = new Map();
  let file = null;
  for (const line of diff.split('\n')) {
    if (line.startsWith('+++ ')) {
      file = line.startsWith('+++ b/') ? line.slice(6) : null;
      if (file && !out.has(file)) out.set(file, []);
    } else if (file && line.startsWith('@@')) {
      const m = /\+(\d+)(?:,(\d+))?/.exec(line);
      if (!m) continue;
      const start = Number(m[1]);
      const count = m[2] === undefined ? 1 : Number(m[2]);
      for (let i = 0; i < count; i++) out.get(file).push(start + i);
    }
  }
  return out;
}

/**
 * Mutation score per file from a Stryker JSON report (mutation-testing-report-schema), in percent with one decimal.
 * Score = (killed + timeout) / (killed + timeout + survived + no coverage). Files without valid mutants are skipped.
 * @param {{ files: Record<string, { mutants: { status: string }[] }> }} report
 * @returns {Record<string, number>}
 */
export function mutationScores(report) {
  const out = {};
  for (const [file, { mutants }] of Object.entries(report.files)) {
    let detected = 0;
    let valid = 0;
    for (const { status } of mutants) {
      if (status === 'Killed' || status === 'Timeout') {
        detected++;
        valid++;
      } else if (status === 'Survived' || status === 'NoCoverage') valid++;
    }
    if (valid > 0) out[file.replace(/\\/g, '/')] = Math.floor((detected / valid) * 1000) / 10;
  }
  return out;
}

/**
 * Tests supprimés avec le code qu'ils testaient : on ne garde pas de tests sur du code mort, donc les planchers
 * « unit-test-files » et « integration-test-files » peuvent baisser d'autant. Un fichier de test supprimé compte
 * seulement s'il importait (import relatif) au moins un fichier source supprimé dans le même diff.
 * @param {string[]} deleted chemins supprimés (relatifs au dépôt)
 * @param {(testFile: string) => string} contentOf contenu du fichier de test avant suppression
 * @param {(file: string) => boolean} isTest
 * @returns {Record<string, Record<string, number>>}
 */
export function deadCodeTestAllowance(deleted, contentOf, isTest) {
  const stem = (f) => f.replace(/\.[cm]?[jt]sx?$/, '');
  const deadSources = new Set(deleted.filter((f) => !isTest(f)).map(stem));
  let unit = 0;
  let integration = 0;
  for (const file of deleted.filter((f) => /\.(test|spec)\.[cm]?[jt]sx?$/.test(f))) {
    const dir = path.posix.dirname(file);
    const specs = [...contentOf(file).matchAll(/\bfrom\s+['"](\.{1,2}\/[^'"]+)['"]/g)].map((m) => m[1]);
    if (!specs.some((spec) => deadSources.has(stem(path.posix.join(dir, spec))))) continue;
    if (file.startsWith('services/core/tests-workers/')) integration++;
    else unit++;
  }
  const floors = {};
  if (unit > 0) floors['unit-test-files'] = unit;
  if (integration > 0) floors['integration-test-files'] = integration;
  return { floors };
}

const RAW_COLOR_RE = /#[0-9a-f]{3,8}\b|\b(?:rgba?|hsla?)\(\s*[\d.]|(?<![-\w])(?:white|black)(?![-\w])/gi;

/**
 * Nombre de couleurs écrites en dur dans les déclarations d'une feuille de style (hex, rgb()/hsl() à valeurs
 * littérales, white/black). Les sélecteurs (#id) et les commentaires ne comptent pas ; `rgba(var(--x), .5)` non plus.
 * Les déclarations de jetons `--nom: …` du premier bloc `:root` sont ignorées quand `tokensFile` est vrai :
 * c'est là que les couleurs du thème sont définies.
 * @param {string} css
 * @param {{ tokensFile?: boolean }} [opts]
 * @returns {number}
 */
export function countRawColors(css, { tokensFile = false } = {}) {
  let code = css.replace(/\/\*[\s\S]*?\*\//g, '');
  if (tokensFile) code = code.replace(/:root\s*\{[^}]*\}/, '');
  let n = 0;
  // Un morceau terminé par « ; » ou « } » est une déclaration ; terminé par « { », c'est un sélecteur.
  for (const [, chunk, end] of code.matchAll(/([^{};]*)([{};])/g)) {
    if (end === '{' || !chunk.includes(':')) continue;
    n += chunk.match(RAW_COLOR_RE)?.length ?? 0;
  }
  return n;
}

/**
 * Zones qui défilent de côté sans place pour l'anneau de focus : règles CSS qui posent `overflow-x: auto|scroll` sans
 * utiliser le jeton `--ring-room` (padding + marge négative) dans le même bloc. Une telle zone coupe l'anneau (et la
 * carte agrandie) de l'élément choisi à son bord. Renvoie les sélecteurs fautifs, dans l'ordre du fichier.
 * @param {string} css
 * @returns {string[]}
 */
export function findScrollersWithoutRingRoom(css) {
  const code = css.replace(/\/\*[\s\S]*?\*\//g, '');
  const out = [];
  for (const [, selector, body] of code.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    if (!/(^|[;\s])overflow-x\s*:\s*(auto|scroll)\b/.test(body)) continue;
    if (/var\(\s*--ring-room\s*\)/.test(body)) continue;
    out.push(selector.trim().replace(/\s+/g, ' '));
  }
  return out;
}

/**
 * Lignes couvertes par fichier Kotlin d'un rapport XML Kover (format JaCoCo) : clé « paquet/Fichier.kt »
 * (ex. app/laststream/core/api/JsonExt.kt), valeur : numéro de ligne -> instructions exécutées (0 = non couverte).
 * @param {string} xml
 * @returns {Map<string, Map<number, number>>}
 */
export function parseKoverXml(xml) {
  const out = new Map();
  for (const pkg of xml.matchAll(/<package name="([^"]*)">([\s\S]*?)<\/package>/g)) {
    for (const sf of pkg[2].matchAll(/<sourcefile name="([^"]+)">([\s\S]*?)<\/sourcefile>/g)) {
      const key = `${pkg[1]}/${sf[1]}`;
      const lines = out.get(key) ?? new Map();
      for (const l of sf[2].matchAll(/<line nr="(\d+)" mi="\d+" ci="(\d+)"/g)) {
        const nr = Number(l[1]);
        lines.set(nr, Math.max(lines.get(nr) ?? 0, Number(l[2])));
      }
      out.set(key, lines);
    }
  }
  return out;
}

/**
 * Score de mutation par fichier d'un rapport Pitest (mutations.xml), en pourcentage à une décimale, clé
 * « paquet/Fichier.kt » (paquet de la classe mutée). Score = (tués + délais dépassés) / (tués + délais + survivants
 * + non couverts) ; les mutants non viables ou en erreur ne comptent pas. Fichiers sans mutant valide ignorés.
 * @param {string} xml
 * @returns {Record<string, number>}
 */
export function pitestScores(xml) {
  const counts = new Map();
  for (const m of xml.matchAll(/<mutation\b[^>]*\bstatus='([A-Z_]+)'[^>]*>([\s\S]*?)<\/mutation>/g)) {
    const source = /<sourceFile>([^<]+)<\/sourceFile>/.exec(m[2])?.[1];
    const cls = /<mutatedClass>([^<]+)<\/mutatedClass>/.exec(m[2])?.[1];
    if (!source || !cls) continue;
    const key = `${cls.split('.').slice(0, -1).join('/')}/${source}`;
    const c = counts.get(key) ?? { detected: 0, valid: 0 };
    if (m[1] === 'KILLED' || m[1] === 'TIMED_OUT') {
      c.detected++;
      c.valid++;
    } else if (m[1] === 'SURVIVED' || m[1] === 'NO_COVERAGE') c.valid++;
    counts.set(key, c);
  }
  const out = {};
  for (const [key, { detected, valid }] of [...counts].sort(([a], [b]) => a.localeCompare(b))) {
    if (valid > 0) out[key] = Math.floor((detected / valid) * 1000) / 10;
  }
  return out;
}
