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
    'concept-7.json': {
      'untested-files': measureUntestedKotlinFiles(sources),
      'ignored-tests': measureIgnoredTests(sources),
    },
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
 * Baselines Kotlin dont chaque clé de premier niveau est une entrée de dette (valeur : objet de métriques), et non une
 * clé de mesure (tableau, compteurs, planchers). Écrites par update-baselines-2-3.mjs (solidDebt, contractDebt).
 */
export const KT_ENTRY_BASELINE_FILES = Object.freeze(['concept-2.json', 'concept-3.json']);

/**
 * Cliquet d'une baseline à entrées : une entrée ajoutée est refusée, une entrée retirée est acceptée ; une métrique
 * qui monte, ou qui apparaît dans une entrée existante, est refusée ; une métrique qui baisse ou disparaît est acceptée.
 * @param {Record<string, Record<string, number>>} prev
 * @param {Record<string, Record<string, number>>} next
 * @returns {string[]}
 */
function findEntryLoosening(prev, next) {
  const out = [];
  for (const [key, metrics] of Object.entries(next)) {
    if (!Object.hasOwn(prev, key)) {
      out.push(`${key}: entrée ajoutée`);
      continue;
    }
    const was = prev[key];
    for (const [metric, value] of Object.entries(metrics)) {
      if (!Object.hasOwn(was, metric)) out.push(`${key}: + ${metric}`);
      else if (value > was[metric]) out.push(`${key}: ${metric} ${was[metric]} -> ${value}`);
    }
  }
  return out;
}

/**
 * Clés « chemin » ou « chemin#fonction » d'une baseline à entrées, suivies d'un renommage git mv (ancien -> nouveau).
 * @param {Record<string, unknown>} baseline
 * @param {Map<string, string>} renames
 * @returns {Record<string, unknown>}
 */
function renameEntryKeys(baseline, renames) {
  const move = (key) => {
    for (const [from, to] of renames) {
      if (key === from) return to;
      if (key.startsWith(`${from}#`)) return to + key.slice(from.length);
    }
    return key;
  };
  return Object.fromEntries(Object.entries(baseline).map(([key, metrics]) => [move(key), metrics]));
}

/**
 * Cliquet ratchet-shrink-only des baselines Kotlin. `before` et `after` sont les contenus par nom de fichier.
 * Format à clés (concepts 1, 4 à 9) : un tableau ne perd que des entrées, un compteur ne peut que baisser, un plancher ne
 * peut que monter ; une clé de mesure supprimée est refusée. Format à entrées (KT_ENTRY_BASELINE_FILES) : voir findEntryLoosening.
 * Un fichier supprimé est refusé ; un fichier absent de `before` n'est pas contrôlé (première introduction).
 * `renames` (ancien chemin -> nouveau, git diff -M) suit les fichiers déplacés dans la base.
 * @param {Map<string, object>} before
 * @param {Map<string, object>} after
 * @param {Map<string, string>} [renames]
 * @returns {string[]}
 */
export function findKtBaselinesLoosening(before, after, renames = new Map()) {
  const out = [];
  for (const [file, prev] of before) {
    if (!after.has(file)) {
      out.push(`${file}: baseline supprimée`);
      continue;
    }
    const next = after.get(file);
    const lines = KT_ENTRY_BASELINE_FILES.includes(path.posix.basename(file))
      ? findEntryLoosening(renameEntryKeys(prev, renames), next)
      : findRatchetLoosening(prev, next, renames);
    for (const v of lines) out.push(`${file}: ${v}`);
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

// ---------------------------------------------------------------------------------------------------------------------
// Concept 7 (TDD) et concept 8 (pyramide) : mesures sur les sources Kotlin.

/** Sourcesets de code de production soumis au TDD (concept 7). */
export const PRODUCTION_SOURCE_SETS = Object.freeze(['commonMain', 'desktopMain', 'androidMain', 'jvmMain']);
/** Points d'entrée minces : hors TDD et hors pyramide. */
export const ENTRY_POINT_MODULES = Object.freeze(['androidApp', 'desktopApp']);
/** Smoke desktop (`--smoke`) : compte pour une étape e2e (concept 8). */
export const SMOKE_FILE = `${KT_APP_DIR}/desktopApp/src/jvmMain/kotlin/app/laststream/desktop/Smoke.kt`;

const LEADING_ANNOTATIONS_RE = /^(?:@[\w.]+(?:\([^)]*\))?[ \t]+)+/;
const TOP_LEVEL_DECL_RE =
  /^((?:(?:public|internal|private|protected|open|abstract|sealed|data|enum|annotation|value|inline|suspend|operator|infix|tailrec|external|expect|actual|const|lateinit|override|fun)[ \t]+)*)(class|object|interface|typealias|fun|val|var)\b[ \t]*(.*)$/;
const DECL_NAME_RE = /^(?:<[^>]*>[ \t]*)?(?:[\w.<>?,* ]+\.)?(\w+)/;
const UI_TEST_RUNTIME_RE = /^[ \t]*import[ \t]+androidx\.compose\.ui\.(?:test|awt)\b/m;

/**
 * Déclarations de premier niveau d'un fichier Kotlin (code sans commentaires ni chaînes) : genre, modificateurs, nom.
 * Les annotations en tête de ligne (`@Composable fun X()`) sont retirées avant de lire le genre ; une ligne indentée
 * n'est pas de premier niveau.
 * @param {string} code
 * @returns {{ kind: string, modifiers: string[], name: string | null }[]}
 */
export function topLevelDeclarations(code) {
  const out = [];
  for (const raw of code.split(/\r?\n/)) {
    const m = TOP_LEVEL_DECL_RE.exec(raw.replace(LEADING_ANNOTATIONS_RE, ''));
    if (!m) continue;
    out.push({ kind: m[2], modifiers: m[1].split(/[ \t]+/).filter(Boolean), name: DECL_NAME_RE.exec(m[3])?.[1] ?? null });
  }
  return out;
}

/**
 * Fichier purement déclaratif : toutes ses déclarations de premier niveau sont des data class, enum class, interface ou
 * typealias. Sans aucune déclaration, il n'y a rien à tester.
 * @param {string} code
 * @returns {boolean}
 */
export function isDeclarativeOnly(code) {
  return topLevelDeclarations(code).every(
    ({ kind, modifiers }) =>
      kind === 'interface' || kind === 'typealias' || (kind === 'class' && (modifiers.includes('data') || modifiers.includes('enum'))),
  );
}

/** Source soumise au TDD : code de production hors points d'entrée, hors fichiers purement déclaratifs. */
export function isTddProductionSource(s) {
  return (
    !s.isTest &&
    PRODUCTION_SOURCE_SETS.includes(s.sourceSet) &&
    !ENTRY_POINT_MODULES.includes(s.module) &&
    !isDeclarativeOnly(s.code)
  );
}

/** Le nom d'un test correspond à celui du fichier : FooTest pour Foo, et FooBarTest (préfixe Foo) aussi. */
function testNameMatches(stem, testStem) {
  return testStem === `${stem}Test` || new RegExp(`^${stem}[A-Z]\\w*Test$`).test(testStem);
}

/**
 * Concept 7 : sources de production sans aucun test qui les référence. Un *Test.kt référence un fichier si son nom
 * correspond (FooTest.kt pour Foo.kt) ou s'il mentionne une classe, un objet ou une fonction de premier niveau du fichier.
 * @param {ReturnType<typeof analyzeKotlinFile>[]} sources
 * @returns {string[]} chemins, triés
 */
export function measureUntestedKotlinFiles(sources) {
  const tests = sources.filter((s) => s.isTest && s.path.endsWith('Test.kt'));
  const out = [];
  for (const s of sources.filter(isTddProductionSource)) {
    const stem = path.posix.basename(s.path, '.kt');
    const names = topLevelDeclarations(s.code)
      .filter((d) => ['class', 'object', 'interface', 'fun'].includes(d.kind) && d.name)
      .map((d) => d.name);
    const referenced = tests.some(
      (t) =>
        testNameMatches(stem, path.posix.basename(t.path, '.kt')) || names.some((n) => new RegExp(`\\b${n}\\b`).test(t.code)),
    );
    if (!referenced) out.push(s.path);
  }
  return out.sort();
}

/**
 * Concept 7 : nombre d'annotations @Ignore par fichier de test (fichiers qui en ont au moins une ; code sans commentaires).
 * @param {ReturnType<typeof analyzeKotlinFile>[]} sources
 * @returns {Record<string, number>} chemin -> nombre, clés triées
 */
export function measureIgnoredTests(sources) {
  const counts = {};
  for (const s of sources) {
    if (!s.isTest) continue;
    const n = s.code.match(/@Ignore\b/g)?.length ?? 0;
    if (n > 0) counts[s.path] = n;
  }
  return Object.fromEntries(Object.keys(counts).sort().map((k) => [k, counts[k]]));
}

/**
 * Concept 8 : fichiers de test par étage. Unitaires : tests de :core, et tests de :player et :ui qui n'exécutent ni Compose UI
 * ni fenêtre (fonctions pures). Intégration : tests de :player et :ui qui les exécutent (androidx.compose.ui.test ou
 * androidx.compose.ui.awt). E2e : 1 si le smoke desktop (Smoke.kt) existe. Un fichier de test est un .kt contenant @Test.
 * @param {ReturnType<typeof analyzeKotlinFile>[]} sources
 * @returns {{ unit: number, integration: number, e2e: number }}
 */
export function measurePyramid(sources) {
  const counts = { unit: 0, integration: 0, e2e: 0 };
  for (const s of sources) {
    if (!s.isTest || !/@Test\b/.test(s.code)) continue;
    if (s.module === 'core') counts.unit++;
    else if (s.module === 'player' || s.module === 'ui') counts[UI_TEST_RUNTIME_RE.test(s.code) ? 'integration' : 'unit']++;
  }
  counts.e2e = sources.some((s) => s.path === SMOKE_FILE) ? 1 : 0;
  return counts;
}

const countAt = (obj, key) => (Object.hasOwn(obj, key) ? obj[key] : 0);

/**
 * Compteurs gelés par fichier : une entrée absente de la baseline vaut 0 (aucune dette nouvelle) ; un compteur ne peut pas
 * dépasser son plafond, et un plafond supérieur à la mesure doit être baissé.
 * @param {Record<string, number>} baseline
 * @param {Record<string, number>} actual
 * @returns {string[]} problèmes, triés
 */
export function findKtCeilingProblems(baseline, actual) {
  const out = [];
  for (const [item, value] of Object.entries(actual)) {
    const ceiling = countAt(baseline, item);
    if (value > ceiling) out.push(`+ ${item} : ${value}, plafond ${ceiling}`);
  }
  for (const [item, ceiling] of Object.entries(baseline)) {
    const value = countAt(actual, item);
    if (value < ceiling) out.push(`- ${item} : mesuré ${value}, plafond ${ceiling} (baisser la baseline : node scripts/arch/kt/update-baselines.mjs)`);
  }
  return out.sort();
}

/**
 * Compare des compteurs mesurés à une clé-objet de baseline (voir findKtCeilingProblems).
 * @param {{ file: string, key: string, actual: Record<string, number> }} params
 */
export function assertKtCeilings({ file, key, actual }) {
  const baseline = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, KT_BASELINES_DIR, file), 'utf8'))[key];
  if (typeof baseline !== 'object' || baseline === null || Array.isArray(baseline)) {
    assert.fail(`${KT_BASELINES_DIR}/${file} : clé « ${key} » absente ou pas un objet. Régénérer : node scripts/arch/kt/update-baselines.mjs`);
  }
  const problems = findKtCeilingProblems(baseline, actual);
  assert.deepEqual(problems, [], `Compteurs « ${key} » (${KT_BASELINES_DIR}/${file}), zéro @Ignore : réparer le test au lieu de l'ignorer.\n${problems.join('\n')}`);
}
