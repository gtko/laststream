// Gardes d'architecture « 10 concepts » pour l'app Kotlin (apps/native) : outils communs.
// Les règles mesurent les sources .kt (hors build/). La dette existante est gelée dans
// scripts/arch/kt/baselines/concept-N.json (listes triées) et ne peut que baisser : une violation nouvelle
// fait échouer le test ; une entrée qui n'est plus violée doit aussi être retirée.
// Après avoir retiré de la dette, régénérer : node scripts/arch/kt/update-baselines.mjs
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

import { evaluateRatchet, findRatchetLoosening, findTarjanSCCs, walkFiles } from '../helpers.mjs';
import { REPO_ROOT } from '../repo.mjs';

export { REPO_ROOT };
export const KT_APP_DIR = 'apps/native';
export const KT_BASELINES_DIR = 'scripts/arch/kt/baselines';

/** Module gradle -> segment de son paquet `app.laststream.<segment>` (androidApp et desktopApp ont un autre nom de paquet). */
export const MODULE_PACKAGE = Object.freeze({ core: 'core', player: 'player', ui: 'ui', androidApp: 'android', desktopApp: 'desktop' });
const PACKAGE_MODULE = new Map(Object.entries(MODULE_PACKAGE).map(([module, segment]) => [segment, module]));

/** Adaptateurs du concept 4 : seuls paquets de core autorisés à importer l'infrastructure. */
export const HEXA_ADAPTER_PACKAGES = Object.freeze(['api', 'data', 'sources', 'tmdb']);
/** Cœur pur du concept 5. */
export const PURE_CORE_PACKAGES = Object.freeze(['model', 'i18n']);
/** Imports interdits à core pour le concept 1 (préfixes de nom qualifié). */
export const CORE_FORBIDDEN_IMPORTS = Object.freeze(['app.laststream.ui', 'app.laststream.player', 'androidx.compose']);

const IMPORT_RE = /^[ \t]*import[ \t]+([\w.]+)(\.\*)?(?:[ \t]+as[ \t]+\w+)?[ \t]*;?[ \t]*$/gm;
const PACKAGE_RE = /^[ \t]*package[ \t]+([\w.]+)/m;

/**
 * Découpe un chemin relatif de source Kotlin : apps/native/<module>/src/<sourceSet>/kotlin/<chemin>.kt.
 * Renvoie null pour tout autre chemin (build/, .kts, autres dossiers).
 * @param {string} relPath chemin POSIX relatif à la racine du dépôt
 * @returns {{ module: string, sourceSet: string, isTest: boolean, pathPackage: string } | null}
 */
export function parseKotlinPath(relPath) {
  const m = /^apps\/native\/([^/]+)\/src\/([^/]+)\/kotlin\/(.+)\.kt$/.exec(relPath);
  if (!m) return null;
  return {
    module: m[1],
    sourceSet: m[2],
    isTest: m[2].endsWith('Test'),
    pathPackage: path.posix.dirname(m[3]).replaceAll('/', '.'),
  };
}

/**
 * Liste les sources .kt de l'app native, hors build/, triées (ordre déterministe).
 * @param {string} [repoRoot]
 * @returns {string[]}
 */
export function listKotlinFiles(repoRoot = REPO_ROOT) {
  return walkFiles(repoRoot, KT_APP_DIR, { extensions: ['.kt'] }).filter((f) => parseKotlinPath(f) !== null);
}

/**
 * Retire les commentaires Kotlin (imbriqués) et le contenu des littéraux de chaîne. Les délimiteurs restent (""),
 * pour que les règles sur le code ne voient ni le texte d'une chaîne ni celui d'un commentaire.
 * Gère les chaînes échappées, les chaînes brutes """…""", les gabarits ${…} (avec chaînes imbriquées)
 * et les littéraux de caractère ('"'), qui n'ouvrent pas de chaîne.
 * @param {string} src
 * @returns {string}
 */
export function stripKotlin(src) {
  return scanKotlin(src, 0, false).out;
}

/**
 * @param {string} src
 * @param {number} start
 * @param {boolean} inTemplate vrai dans un gabarit ${…} : s'arrête à l'accolade fermante
 * @returns {{ out: string, end: number }}
 */
function scanKotlin(src, start, inTemplate) {
  const n = src.length;
  let out = '';
  let i = start;
  let depth = 0;
  while (i < n) {
    const c = src[i];
    const next = src[i + 1];
    if (c === '/' && next === '/') {
      while (i < n && src[i] !== '\n') i++;
    } else if (c === '/' && next === '*') {
      let level = 1;
      i += 2;
      while (i < n && level > 0) {
        if (src[i] === '/' && src[i + 1] === '*') {
          level++;
          i += 2;
        } else if (src[i] === '*' && src[i + 1] === '/') {
          level--;
          i += 2;
        } else {
          if (src[i] === '\n') out += '\n';
          i++;
        }
      }
      out += ' ';
    } else if (c === '"' && src.startsWith('"""', i)) {
      const close = src.indexOf('"""', i + 3);
      const end = close === -1 ? n : close + 3;
      out += `""${src.slice(i, end).replace(/[^\n]/g, '')}`;
      i = end;
    } else if (c === '"') {
      i++;
      while (i < n && src[i] !== '"' && src[i] !== '\n') {
        if (src[i] === '\\') i += 2;
        else if (src[i] === '$' && src[i + 1] === '{') i = scanKotlin(src, i + 2, true).end;
        else i++;
      }
      if (src[i] === '"') i++;
      out += '""';
    } else if (c === "'" && /^'(?:\\u[0-9a-fA-F]{4}|\\.|[^'\\\n])'/.test(src.slice(i, i + 10))) {
      const ch = /^'(?:\\u[0-9a-fA-F]{4}|\\.|[^'\\\n])'/.exec(src.slice(i, i + 10))[0];
      out += "''";
      i += ch.length;
    } else {
      if (inTemplate) {
        if (c === '{') depth++;
        else if (c === '}') {
          if (depth === 0) return { out, end: i + 1 };
          depth--;
        }
      }
      out += c;
      i++;
    }
  }
  return { out, end: i };
}

/**
 * Lit une source Kotlin : code sans commentaires ni chaînes, paquet déclaré, imports (« a.b.* » pour un import joker).
 * @param {string} relPath
 * @param {string} src
 * @returns {{ path: string, module: string, sourceSet: string, isTest: boolean, packageName: string, imports: string[], code: string }}
 */
export function analyzeKotlinFile(relPath, src) {
  const where = parseKotlinPath(relPath);
  if (!where) throw new Error(`source Kotlin hors ${KT_APP_DIR}/<module>/src/<sourceSet>/kotlin : ${relPath}`);
  const code = stripKotlin(src);
  const declared = PACKAGE_RE.exec(code);
  return {
    path: relPath,
    module: where.module,
    sourceSet: where.sourceSet,
    isTest: where.isTest,
    packageName: declared ? declared[1] : where.pathPackage,
    imports: [...code.matchAll(IMPORT_RE)].map((m) => (m[2] ? `${m[1]}.*` : m[1])),
    code,
  };
}

/**
 * Charge et analyse toutes les sources de l'app native.
 * @param {string} [repoRoot]
 */
export function loadKotlinSources(repoRoot = REPO_ROOT) {
  return listKotlinFiles(repoRoot).map((f) => analyzeKotlinFile(f, fs.readFileSync(path.join(repoRoot, f), 'utf8')));
}

/**
 * Paquet de premier niveau sous app.laststream.core d'une déclaration « package » (« api » pour
 * app.laststream.core.api), ou null pour la racine.
 * @param {string | null | undefined} name
 * @returns {string | null}
 */
export function corePackageOf(name) {
  const m = /^app\.laststream\.core\.([a-z]\w*)/.exec(name ?? '');
  return m ? m[1] : null;
}

/**
 * Paquet de core désigné par un import : le segment après core s'il est suivi d'un nom ou d'un joker
 * (app.laststream.core.api.X, app.laststream.core.tmdb.*). Un import nommant une fonction de la racine du paquet
 * (app.laststream.core.testGraph) renvoie null : ce n'est pas un sous-paquet.
 * @param {string | null | undefined} name
 * @returns {string | null}
 */
export function corePackageOfImport(name) {
  const m = /^app\.laststream\.core\.([a-z]\w*)\.[\w.*]+$/.exec(name ?? '');
  return m ? m[1] : null;
}

/**
 * Module gradle désigné par un nom qualifié app.laststream.<segment>…, ou null (autre nom, segment inconnu).
 * @param {string | null | undefined} name
 * @returns {string | null}
 */
export function moduleOfQualifiedName(name) {
  const m = /^app\.laststream\.(\w+)(?:\.|$)/.exec(name ?? '');
  return m ? (PACKAGE_MODULE.get(m[1]) ?? null) : null;
}

/** Arêtes « module -> module » (sources de tous les sourceSets, tests compris), triées. */
function moduleEdgePairs(sources) {
  const pairs = new Set();
  for (const s of sources) {
    for (const imp of s.imports) {
      const to = moduleOfQualifiedName(imp);
      if (to !== null && to !== s.module) pairs.add(`${s.module} -> ${to}`);
    }
  }
  return [...pairs].sort();
}

/** Carte des dépendances entre modules gradle (« ui -> core »). */
export function measureModuleDependencies(sources) {
  return moduleEdgePairs(sources);
}

/** Carte des dépendances entre paquets de premier niveau de :core (« api -> data »), sans la racine. */
export function measureCorePackageDependencies(sources) {
  const pairs = new Set();
  for (const s of sources) {
    if (s.module !== 'core') continue;
    const from = corePackageOf(s.packageName);
    if (from === null) continue;
    for (const imp of s.imports) {
      const to = corePackageOfImport(imp);
      if (to !== null && to !== from) pairs.add(`${from} -> ${to}`);
    }
  }
  return [...pairs].sort();
}

/** Composantes fortement connexes de plus d'un module : un cycle entre modules gradle. */
export function findModuleCycles(sources) {
  const adjacency = new Map();
  for (const edge of moduleEdgePairs(sources)) {
    const [from, to] = edge.split(' -> ');
    for (const node of [from, to]) if (!adjacency.has(node)) adjacency.set(node, new Set());
    adjacency.get(from).add(to);
  }
  return findTarjanSCCs(adjacency);
}

/**
 * Imports de core vers ui, player ou androidx.compose (interdits, sans dette gelée).
 * @returns {string[]} « fichier :: import », triés
 */
export function findCoreForbiddenImports(sources) {
  const out = [];
  for (const s of sources) {
    if (s.module !== 'core') continue;
    for (const imp of s.imports) {
      if (CORE_FORBIDDEN_IMPORTS.some((p) => imp === p || imp.startsWith(`${p}.`))) out.push(`${s.path} :: ${imp}`);
    }
  }
  return out.sort();
}

/** Règles « infrastructure » du concept 4, sur le code sans commentaires ni chaînes. */
const INFRA_RULES = Object.freeze({
  'io.ktor': /\bio\.ktor\./,
  'java.io': /\bjava\.io\./,
  'java.nio': /\bjava\.nio\./,
  'System.getenv': /\bSystem\s*\.\s*getenv\b/,
});

/** Règles « cœur pur » du concept 5 : infrastructure, effets de bord, temps, hasard non graine, affichage. */
const PURE_RULES = Object.freeze({
  'io.ktor': INFRA_RULES['io.ktor'],
  'java.io': INFRA_RULES['java.io'],
  'java.nio': INFRA_RULES['java.nio'],
  'kotlinx.coroutines.delay': (code) =>
    /\bkotlinx\.coroutines\.delay\b/.test(code) || (/\bimport\s+kotlinx\.coroutines\.\*/.test(code) && /(?<![.\w])delay\s*\(/.test(code)),
  Dispatchers: /\bDispatchers\b/,
  'Clock.System': /\bClock\s*\.\s*System\b/,
  // Hasard sans graine : Random.Default, Random.nextX(…), Random(), .shuffled(), .random(), .randomOrNull().
  Random: /\bRandom\s*\.\s*(?:Default\b|next\w*\s*\()|\bRandom\s*\(\s*\)|\.\s*(?:shuffled|random|randomOrNull)\s*\(\s*\)/,
  println: /\bprintln\s*\(/,
});

/** @param {string} rule @param {string} code */
function ruleHits(rule, pattern, code) {
  return typeof pattern === 'function' ? pattern(code) : pattern.test(code);
}

/**
 * Concept 4 : dans core/src/commonMain, l'infrastructure n'est importée que par les paquets adaptateurs.
 * @returns {string[]} « fichier :: règle », triés
 */
export function measureHexagonalDebt(sources) {
  const out = [];
  for (const s of sources) {
    if (s.module !== 'core' || s.sourceSet !== 'commonMain') continue;
    if (HEXA_ADAPTER_PACKAGES.includes(corePackageOf(s.packageName))) continue;
    for (const [rule, pattern] of Object.entries(INFRA_RULES)) if (ruleHits(rule, pattern, s.code)) out.push(`${s.path} :: ${rule}`);
  }
  return out.sort();
}

/**
 * Concept 5 : les paquets model et i18n de core restent purs.
 * @returns {string[]} « fichier :: règle », triés
 */
export function measureCoeurPurDebt(sources) {
  const out = [];
  for (const s of sources) {
    if (s.module !== 'core' || s.isTest || !PURE_CORE_PACKAGES.includes(corePackageOf(s.packageName))) continue;
    for (const [rule, pattern] of Object.entries(PURE_RULES)) if (ruleHits(rule, pattern, s.code)) out.push(`${s.path} :: ${rule}`);
  }
  return out.sort();
}

const READ_FUN_RE = /\bfun\b[^({=]*?\b((?:get|find|load|list|is|has)\w*)\s*\(/g;
const WRITE_PATTERNS = Object.freeze([
  /\.update\b/,
  /\.put\s*\(/,
  /\.set\s*\(/,
  /\.remove\s*\(/,
  /\.emit\s*\(/,
  /\.save\w*\s*\(/,
  /\bthis\s*\.\s*\w+\s*[-+*/%]?=(?!=)/,
  /\b_\w*\.value\s*[-+*/%]?=(?!=)/,
]);

/** Corps d'une fonction dont la signature s'arrête juste après sa parenthèse ouvrante ; '' si elle n'a pas de corps. */
function functionBody(code, from) {
  let depth = 1;
  let i = from;
  while (i < code.length && depth > 0) {
    if (code[i] === '(') depth++;
    else if (code[i] === ')') depth--;
    i++;
  }
  while (i < code.length && !/[{=\n]/.test(code[i])) i++;
  if (code[i] === '{') {
    let level = 0;
    for (let j = i; j < code.length; j++) {
      if (code[j] === '{') level++;
      else if (code[j] === '}') {
        level--;
        if (level === 0) return code.slice(i, j + 1);
      }
    }
    return code.slice(i);
  }
  if (code[i] === '=') {
    let depthExpr = 0;
    let j = i + 1;
    for (; j < code.length; j++) {
      const ch = code[j];
      if (ch === '(' || ch === '[' || ch === '{') depthExpr++;
      else if (ch === ')' || ch === ']' || ch === '}') depthExpr--;
      else if (ch === '\n' && depthExpr <= 0 && !/^\s*\./.test(code.slice(j + 1, j + 200))) break;
    }
    return code.slice(i + 1, j);
  }
  return '';
}

/**
 * Heuristique CQRS : une fonction nommée get, find, load, list, is ou has (préfixe) dont le corps écrit (.update, .put(,
 * .set(, .remove(, .emit(, .save…(, affectation de this.x ou de _x.value) est une lecture qui écrit.
 * @param {string} code code Kotlin sans commentaires ni chaînes
 * @returns {string[]} noms de fonctions, triés, sans doublon
 */
export function findKotlinQueriesThatWrite(code) {
  const names = new Set();
  for (const m of code.matchAll(READ_FUN_RE)) {
    const body = functionBody(code, m.index + m[0].length);
    if (body && WRITE_PATTERNS.some((re) => re.test(body))) names.add(m[1]);
  }
  return [...names].sort();
}

/**
 * Concept 6 : aucune lecture (hors tests) ne contient d'écriture évidente.
 * @returns {string[]} « fichier :: fonction », triés
 */
export function measureCqrsDebt(sources) {
  const out = new Set();
  for (const s of sources) {
    if (s.isTest) continue;
    for (const name of findKotlinQueriesThatWrite(s.code)) out.add(`${s.path} :: ${name}`);
  }
  return [...out].sort();
}

/**
 * Valeurs attendues de toutes les baselines, par fichier : { 'concept-1.json': { 'module-dependencies': [...], … }, … }.
 * @param {ReturnType<typeof analyzeKotlinFile>[]} sources
 */
export function measureBaselines(sources) {
  return {
    'concept-1.json': {
      'core-package-dependencies': measureCorePackageDependencies(sources),
      'module-dependencies': measureModuleDependencies(sources),
    },
    'concept-4.json': { 'hexa-core-infra-outside-adapters': measureHexagonalDebt(sources) },
    'concept-5.json': { 'coeur-pur-violations': measureCoeurPurDebt(sources) },
    'concept-6.json': { 'cqrs-queries-that-write': measureCqrsDebt(sources) },
  };
}

/** Sérialisation déterministe : clés triées, 2 espaces, fin de ligne. */
export function serializeBaseline(value) {
  const sorted = Object.fromEntries(Object.keys(value).sort().map((k) => [k, value[k]]));
  return `${JSON.stringify(sorted, null, 2)}\n`;
}

/**
 * Compare un résultat mesuré à une clé de baseline figée : toute violation nouvelle ou entrée obsolète échoue.
 * @param {{ file: string, key: string, actual: string[] }} params
 */
export function assertKtRatchet({ file, key, actual }) {
  const baseline = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, KT_BASELINES_DIR, file), 'utf8'));
  if (!Array.isArray(baseline[key])) {
    assert.fail(`${KT_BASELINES_DIR}/${file} : clé « ${key} » absente. Régénérer : node scripts/arch/kt/update-baselines.mjs`);
  }
  const { ok, unexpected, stale } = evaluateRatchet({ actual, baseline: baseline[key] });
  if (ok) return;
  const lines = [`Cliquet violé pour « ${key} » (${KT_BASELINES_DIR}/${file}) :`];
  for (const x of unexpected) lines.push(`  + ${x} : nouvelle violation, corriger le code (ne pas l'ajouter à la baseline)`);
  for (const x of stale) lines.push(`  - ${x} : n'est plus violé, retirer l'entrée (node scripts/arch/kt/update-baselines.mjs)`);
  assert.fail(lines.join('\n'));
}

/**
 * Cliquet ratchet-shrink-only des baselines Kotlin. `before` et `after` sont les contenus par nom de fichier.
 * Un tableau ne perd que des entrées, un compteur ne peut que baisser ; un fichier ou une clé supprimés sont refusés.
 * Un fichier absent de `before` n'est pas contrôlé (première introduction).
 * @param {Map<string, object>} before
 * @param {Map<string, object>} after
 * @returns {string[]}
 */
export function findKtBaselinesLoosening(before, after) {
  const out = [];
  for (const [file, prev] of before) {
    if (!after.has(file)) {
      out.push(`${file}: baseline supprimée`);
      continue;
    }
    for (const v of findRatchetLoosening(prev, after.get(file))) out.push(`${file}: ${v}`);
  }
  return out.sort();
}

/**
 * Fichiers de baseline Kotlin présents à une référence git (tri déterministe). Référence absente : aucun fichier.
 * @param {string} baseRef
 * @returns {string[]}
 */
export function listKtBaselinesAt(baseRef) {
  try {
    return execFileSync('git', ['ls-tree', '-r', '--name-only', baseRef, '--', KT_BASELINES_DIR], { cwd: REPO_ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })
      .split('\n')
      .filter((f) => f.endsWith('.json'))
      .sort();
  } catch {
    return [];
  }
}
