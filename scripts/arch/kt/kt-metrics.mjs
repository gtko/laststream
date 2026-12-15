// Analyse textuelle déterministe du Kotlin de apps/native, pour les gardes « 10 concepts » (concepts 2 et 3).
// Ce n'est pas un parseur : commentaires et littéraux sont blanchis (longueurs, positions et retours à la ligne
// conservés), puis les fonctions sont découpées par équilibrage de parenthèses et d'accolades, ou par l'expression `= …`.
// Les comptes sont approchés. Les gardes ne tiennent que la dette gelée dans baselines/ (plafonds qui ne peuvent que baisser).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { countLines, walkFiles } from '../helpers.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = path.resolve(HERE, '..', '..', '..');
export const BASELINES_DIR = path.join(HERE, 'baselines');
export const KT_ROOT = 'apps/native';
export const LIMITS = Object.freeze({ fichierLignes: 800, lignes: 80, parametres: 4, parametresCompose: 8, complexite: 15 });

const KT_SOURCE_RE = /^apps\/native\/[^/]+\/src\/([^/]+)\/kotlin\/.+\.kt$/;

/**
 * Blanchit commentaires (imbriqués), chaînes (y compris """brutes""" et templates ${…}) et caractères.
 * Les délimiteurs de littéraux (" et ') restent visibles pour que la fin d'une ligne reste un jeton non blanc.
 * Le contenu des identifiants entre accents graves devient `x` (pas de faux mot-clé) ; les accents restent.
 * Longueur et retours à la ligne sont conservés : les index de `code` valent pour `src`.
 * @param {string} src
 * @returns {string}
 */
export function stripKotlin(src) {
  const n = src.length;
  const out = new Array(n);
  const blank = (k) => {
    out[k] = src[k] === '\n' ? '\n' : ' ';
  };
  const skipChar = (start) => {
    let k = start;
    out[k] = "'";
    k++;
    if (k < n && src[k] === '\\') {
      blank(k);
      k++;
      if (k < n && src[k] !== '\n') {
        blank(k);
        k++;
      }
    }
    while (k < n && src[k] !== "'" && src[k] !== '\n') {
      blank(k);
      k++;
    }
    if (k < n && src[k] === "'") {
      out[k] = "'";
      k++;
    }
    return k;
  };
  const skipTemplate = (start) => {
    let k = start;
    let depth = 1;
    while (k < n) {
      const ch = src[k];
      if (ch === '"') {
        k = skipString(k);
        continue;
      }
      if (ch === "'") {
        k = skipChar(k);
        continue;
      }
      if (ch === '{') depth++;
      else if (ch === '}' && --depth === 0) {
        blank(k);
        return k + 1;
      }
      blank(k);
      k++;
    }
    return k;
  };
  const skipString = (start) => {
    let k = start;
    if (src.startsWith('"""', k)) {
      out[k] = '"';
      out[k + 1] = '"';
      out[k + 2] = '"';
      k += 3;
      while (k < n) {
        if (src.startsWith('"""', k)) {
          while (k < n && src[k] === '"') {
            out[k] = '"';
            k++;
          }
          return k;
        }
        if (src[k] === '$' && src[k + 1] === '{') {
          blank(k);
          blank(k + 1);
          k = skipTemplate(k + 2);
          continue;
        }
        blank(k);
        k++;
      }
      return k;
    }
    out[k] = '"';
    k++;
    while (k < n && src[k] !== '\n') {
      const ch = src[k];
      if (ch === '\\') {
        blank(k);
        k++;
        if (k < n && src[k] !== '\n') {
          blank(k);
          k++;
        }
        continue;
      }
      if (ch === '"') {
        out[k] = '"';
        return k + 1;
      }
      if (ch === '$' && src[k + 1] === '{') {
        blank(k);
        blank(k + 1);
        k = skipTemplate(k + 2);
        continue;
      }
      blank(k);
      k++;
    }
    return k;
  };

  let i = 0;
  while (i < n) {
    const ch = src[i];
    const next = src[i + 1];
    if (ch === '/' && next === '/') {
      while (i < n && src[i] !== '\n') {
        blank(i);
        i++;
      }
    } else if (ch === '/' && next === '*') {
      let depth = 0;
      do {
        if (src[i] === '/' && src[i + 1] === '*') {
          blank(i);
          blank(i + 1);
          i += 2;
          depth++;
        } else if (src[i] === '*' && src[i + 1] === '/') {
          blank(i);
          blank(i + 1);
          i += 2;
          depth--;
        } else {
          blank(i);
          i++;
        }
      } while (depth > 0 && i < n);
    } else if (ch === '"') {
      i = skipString(i);
    } else if (ch === "'") {
      i = skipChar(i);
    } else if (ch === '`') {
      out[i] = '`';
      i++;
      while (i < n && src[i] !== '`' && src[i] !== '\n') {
        out[i] = 'x';
        i++;
      }
      if (i < n && src[i] === '`') {
        out[i] = '`';
        i++;
      }
    } else {
      out[i] = ch;
      i++;
    }
  }
  return out.join('');
}

function lineStarts(code) {
  const starts = [0];
  for (let k = 0; k < code.length; k++) if (code.charCodeAt(k) === 10) starts.push(k + 1);
  return starts;
}

/** Numéro de ligne (1-based) de l'index `idx`. */
function lineOf(starts, idx) {
  let lo = 0;
  let hi = starts.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (starts[mid] <= idx) lo = mid;
    else hi = mid - 1;
  }
  return lo + 1;
}

const skipWs = (code, k) => {
  let i = k;
  while (i < code.length && /\s/.test(code[i])) i++;
  return i;
};

const lastNonWs = (code, from) => {
  let k = Math.min(from, code.length - 1);
  while (k > 0 && /\s/.test(code[k])) k--;
  return k;
};

/** Index de la parenthèse / accolade / crochet fermant celui d'`open` (tous types confondus), -1 si absent. */
function matchClose(code, open) {
  let depth = 0;
  for (let k = open; k < code.length; k++) {
    const ch = code[k];
    if (ch === '(' || ch === '{' || ch === '[') depth++;
    else if (ch === ')' || ch === '}' || ch === ']') {
      depth--;
      if (depth === 0) return k;
    }
  }
  return -1;
}

/** Index du `>` fermant le `<` d'`open` (les `->` ne comptent pas), -1 si absent. */
function matchAngle(code, open) {
  let depth = 0;
  for (let k = open; k < code.length; k++) {
    const ch = code[k];
    if (ch === '<') depth++;
    else if (ch === '>' && code[k - 1] !== '-') {
      depth--;
      if (depth === 0) return k;
    }
  }
  return -1;
}

/** Nombre de paramètres entre `from` et `to` (virgules de premier niveau ; une virgule finale n'en ajoute pas). */
function countParams(code, from, to) {
  let depth = 0;
  let count = 0;
  let content = false;
  for (let k = from; k < to; k++) {
    const ch = code[k];
    if (ch === ',' && depth === 0) {
      if (content) count++;
      content = false;
      continue;
    }
    if (ch === '(' || ch === '[' || ch === '{' || ch === '<') depth++;
    else if (ch === ')' || ch === ']' || ch === '}' || (ch === '>' && code[k - 1] !== '-')) {
      if (depth > 0) depth--;
    }
    if (!/\s/.test(ch)) content = true;
  }
  return content ? count + 1 : count;
}

/**
 * Corps d'une fonction : après `)` (et type de retour éventuel), soit `{…}` (bloc), soit `= …` (expression), soit rien
 * (déclaration abstraite, interface). `sigEnd` marque la fin de la signature (début du corps s'il existe).
 */
function findBody(code, q) {
  const n = code.length;
  const k = skipWs(code, q);
  if (code[k] === '{') return { kind: 'block', open: k, sigEnd: k };
  if (code[k] === '=' && code[k + 1] !== '=') return { kind: 'expr', eq: k, sigEnd: k };
  if (code[k] !== ':') return { kind: 'none', sigEnd: q };
  let ang = 0;
  let par = 0;
  let r = k + 1;
  for (; r < n; r++) {
    const ch = code[r];
    if (ch === '\n' && ang <= 0 && par <= 0) break;
    if ((ch === '}' || ch === ';') && ang <= 0 && par <= 0) break;
    if (ch === '(' || ch === '[') par++;
    else if (ch === ')' || ch === ']') par--;
    else if (ch === '<') ang++;
    else if (ch === '>' && code[r - 1] !== '-') ang--;
    else if (par <= 0 && ang <= 0) {
      if (ch === '{') return { kind: 'block', open: r, sigEnd: r };
      if (ch === '=' && code[r + 1] !== '=') return { kind: 'expr', eq: r, sigEnd: r };
    }
  }
  return { kind: 'none', sigEnd: r };
}

const CONTINUATION_RE = /\s*(?:\?\.|\?:|\.(?!\.)|&&|\|\||else\b)/y;

/** Une fin de ligne (hors parenthèses) prolonge-t-elle l'expression ? Opérateur en fin de ligne ou suite en début de ligne. */
function continuesExpression(code, eq, nl) {
  let k = nl - 1;
  while (k > eq && (code[k] === ' ' || code[k] === '\t' || code[k] === '\r')) k--;
  if ('&|+-*/=,.:'.includes(code[k])) return true;
  CONTINUATION_RE.lastIndex = nl;
  return CONTINUATION_RE.test(code);
}

/** Fin (exclusive) d'une expression `= …` commencée au `=` d'index `eq`. */
function expressionEnd(code, eq) {
  let depth = 0;
  for (let r = eq + 1; r < code.length; r++) {
    const ch = code[r];
    if (ch === '(' || ch === '[' || ch === '{') depth++;
    else if (ch === ')' || ch === ']' || ch === '}') {
      depth--;
      if (depth < 0) return r;
    } else if (depth === 0 && ch === ';') return r;
    else if (depth === 0 && ch === '\n' && !continuesExpression(code, eq, r)) return r;
  }
  return code.length;
}

/** Positions des `->` de branches de `when` (hors `else`, hors `->` de lambdas et de types de fonction). */
function whenArrowPositions(code) {
  const positions = [];
  for (const m of code.matchAll(/\bwhen\b/g)) {
    let k = skipWs(code, m.index + 4);
    if (code[k] === '(') {
      const close = matchClose(code, k);
      if (close < 0) continue;
      k = skipWs(code, close + 1);
    }
    if (code[k] !== '{') continue;
    const end = matchClose(code, k);
    if (end < 0) continue;
    let depth = 0;
    let segStart = k + 1;
    for (let r = k + 1; r < end; r++) {
      const ch = code[r];
      if (ch === '(' || ch === '[' || ch === '{') depth++;
      else if (ch === ')' || ch === ']' || ch === '}') depth--;
      else if (depth === 0) {
        if (ch === '\n' || ch === ';') segStart = r + 1;
        else if (ch === '-' && code[r + 1] === '>') {
          if (code.slice(segStart, r).trim() !== 'else') positions.push(r);
          r++;
        }
      }
    }
  }
  return positions;
}

// Décisions comptées : if (y compris « else if »), for, while, do (do-while compte donc 2, approximation assumée),
// catch, &&, ||, ?: ; `?.` ne compte pas. Les branches de when sont ajoutées par whenArrowPositions.
const DECISION_RES = [/\bif\b/g, /\bfor\b/g, /\bwhile\b/g, /\bdo\b/g, /\bcatch\b/g, /&&/g, /\|\|/g, /\?:/g];

function decisionPositions(code) {
  const positions = [];
  for (const re of DECISION_RES) for (const m of code.matchAll(re)) positions.push(m.index);
  return positions.concat(whenArrowPositions(code));
}

// Modificateurs et annotations juste avant `fun` (fenêtre arrière) : @Composable, visibilité, suspend…
const PREFIX_RE =
  /(?:(?:@[\w.]+(?:\s*\([^()]*\))?|\b(?:public|private|internal|protected|override|suspend|inline|operator|infix|tailrec|external|open|final|abstract|actual|expect|const)\b)\s*)*$/;

/** Affecte chaque décision à la fonction la plus interne dont le corps la contient (les fonctions imbriquées sont à part). */
function assignComplexity(code, fns) {
  const withBody = fns.filter((f) => f.range);
  for (const d of decisionPositions(code)) {
    let owner = null;
    for (const f of withBody) {
      if (d >= f.range[0] && d <= f.range[1] && (!owner || f.range[0] > owner.range[0])) owner = f;
    }
    if (owner) owner.complexity++;
  }
}

/**
 * Fonctions nommées d'un fichier Kotlin (hors lambdas, fonctions anonymes `fun (…)` et `fun interface`).
 * @param {string} src
 * @returns {{ name: string, line: number, lines: number, params: number, composable: boolean, isPublic: boolean, sig: string, complexity: number }[]}
 */
export function kotlinFunctions(src) {
  const code = stripKotlin(src);
  const starts = lineStarts(code);
  const fns = [];
  for (const m of code.matchAll(/\bfun\b/g)) {
    const p = m.index;
    let j = skipWs(code, p + 3);
    if (code[j] === '<') {
      const close = matchAngle(code, j);
      if (close < 0) continue;
      j = skipWs(code, close + 1);
    }
    if (/^interface\b/.test(code.slice(j, j + 20))) continue;
    if (code[j] === '(') continue;
    const open = code.indexOf('(', j);
    if (open < 0) continue;
    if (/[{};=]/.test(code.slice(j, open))) continue;
    const nameMatch = /(`[^`\n]+`|[\p{L}_][\p{L}\p{N}_]*)\s*$/u.exec(src.slice(j, open));
    if (!nameMatch) continue;
    const close = matchClose(code, open);
    if (close < 0) continue;
    const body = findBody(code, close + 1);
    let endIdx;
    if (body.kind === 'block') {
      const e = matchClose(code, body.open);
      endIdx = e < 0 ? code.length - 1 : e;
    } else if (body.kind === 'expr') {
      endIdx = lastNonWs(code, expressionEnd(code, body.eq) - 1);
    } else {
      endIdx = lastNonWs(code, body.sigEnd - 1);
    }
    let range = null;
    if (body.kind === 'block') range = [body.open, endIdx];
    else if (body.kind === 'expr') range = [body.eq, endIdx];
    const tail = PREFIX_RE.exec(code.slice(Math.max(0, p - 400), p))[0];
    const line = lineOf(starts, p);
    fns.push({
      name: nameMatch[1].replace(/`/g, ''),
      line,
      lines: lineOf(starts, endIdx) - line + 1,
      params: countParams(code, open + 1, close),
      composable: /@(?:[\w.]*\.)?Composable\b/.test(tail),
      isPublic: !/\b(?:private|internal|protected)\b/.test(tail),
      sig: code.slice(j, body.sigEnd),
      complexity: 1,
      range,
    });
  }
  assignComplexity(code, fns);
  return fns.map(({ range, ...fn }) => fn);
}

const countMatches = (text, re) => (text.match(re) ?? []).length;

/**
 * Comptes de contrats d'un fichier : `!!`, cast non sûr ` as ` (ni `as?`, ni alias d'import), `@Suppress(`,
 * `lateinit var` (hors module ui), `Any` dans la signature d'une fonction publique (`: Any`, `<Any>`, `Any?`).
 * @param {string} src
 * @param {string} module premier segment après apps/native (ex. « ui »)
 * @returns {{ bang: number, cast: number, suppress: number, lateinit: number, any: number }}
 */
export function contractCounts(src, module = '') {
  const code = stripKotlin(src);
  const noImports = code.replace(/^[ \t]*import\b.*$/gm, '');
  const publicSigs = kotlinFunctions(src)
    .filter((f) => f.isPublic)
    .map((f) => f.sig)
    .join('\n');
  return {
    bang: countMatches(code, /[\w)\]}`]\s*!!/g),
    cast: countMatches(noImports, /(?<=\s)as(?=\s)/g),
    suppress: countMatches(code, /@(?:file:)?Suppress\s*\(/g),
    lateinit: module === 'ui' ? 0 : countMatches(code, /\blateinit\s+var\b/g),
    any: countMatches(publicSigs, /:\s*Any\b|<\s*Any\s*>|\bAny\?/g),
  };
}

/** Vrai si le chemin (relatif, POSIX) est dans un source set de test (commonTest, desktopTest, androidHostTest…). */
export function isKtTestPath(rel) {
  const m = KT_SOURCE_RE.exec(rel);
  return m ? /test/i.test(m[1]) : false;
}

/** Sources Kotlin de apps/native hors build/ et hors source sets de test, triées. */
export function ktSourceFiles(repoRoot = REPO_ROOT) {
  return walkFiles(repoRoot, KT_ROOT, { extensions: ['.kt'] }).filter((f) => KT_SOURCE_RE.test(f) && !isKtTestPath(f));
}

const readKt = (repoRoot, rel) => fs.readFileSync(path.join(repoRoot, rel), 'utf8');
const ktModule = (rel) => rel.split('/')[2];

/**
 * Dette SOLID (concept 2) : `chemin` → { lignes } si le fichier dépasse 800 lignes ;
 * `chemin#fonction` → { lignes?, parametres?, complexite? } pour chaque règle dépassée (fonction).
 * Les homonymes dans un même fichier prennent `~2`, `~3`… dans l'ordre d'apparition.
 */
export function solidDebt(repoRoot = REPO_ROOT, files = ktSourceFiles(repoRoot)) {
  const debt = {};
  for (const rel of files) {
    const src = readKt(repoRoot, rel);
    const fileLines = countLines(src);
    if (fileLines > LIMITS.fichierLignes) debt[rel] = { lignes: fileLines };
    const seen = new Map();
    for (const fn of kotlinFunctions(src)) {
      const occurrence = (seen.get(fn.name) ?? 0) + 1;
      seen.set(fn.name, occurrence);
      const key = `${rel}#${occurrence === 1 ? fn.name : `${fn.name}~${occurrence}`}`;
      const over = {};
      if (fn.lines > LIMITS.lignes) over.lignes = fn.lines;
      if (fn.params > (fn.composable ? LIMITS.parametresCompose : LIMITS.parametres)) over.parametres = fn.params;
      if (fn.complexity > LIMITS.complexite) over.complexite = fn.complexity;
      if (Object.keys(over).length > 0) debt[key] = over;
    }
  }
  return sortDeep(debt);
}

/** Dette de contrats (concept 3) : `chemin` → { bang?, cast?, suppress?, lateinit?, any? }, compteurs non nuls seulement. */
export function contractDebt(repoRoot = REPO_ROOT, files = ktSourceFiles(repoRoot)) {
  const debt = {};
  for (const rel of files) {
    const counts = contractCounts(readKt(repoRoot, rel), ktModule(rel));
    const nonZero = Object.fromEntries(Object.entries(counts).filter(([, v]) => v > 0));
    if (Object.keys(nonZero).length > 0) debt[rel] = nonZero;
  }
  return sortDeep(debt);
}

/**
 * Compare une mesure à ses plafonds gelés. `actual` et `ceilings` : { clé: { métrique: valeur } }, où `actual`
 * ne contient que les métriques hors règle (ou non nulles). Préfixe `+` : nouvelle entrée ou plafond dépassé.
 * Préfixe `-` : entrée revenue sous la limite, à retirer de la base.
 * @returns {string[]}
 */
export function ceilingProblems(actual, ceilings) {
  const problems = [];
  for (const [key, metrics] of Object.entries(actual)) {
    for (const [metric, value] of Object.entries(metrics)) {
      const ceiling = ceilings[key]?.[metric];
      if (ceiling === undefined) problems.push(`+ ${key} : ${metric} = ${value}, hors plafond gelé (à corriger)`);
      else if (value > ceiling) problems.push(`+ ${key} : ${metric} = ${value}, plafond gelé ${ceiling} (ne peut pas monter)`);
    }
  }
  for (const [key, metrics] of Object.entries(ceilings)) {
    for (const metric of Object.keys(metrics)) {
      if (actual[key]?.[metric] === undefined) problems.push(`- ${key} : ${metric} repassé sous la limite, retirer l'entrée`);
    }
  }
  return problems;
}

/** Sous-ensemble de la dette : clés retenues par `keep`, restreint à la métrique `metric`. */
export function filterDebt(debt, keep, metric) {
  const out = {};
  for (const [key, metrics] of Object.entries(debt)) {
    if (keep(key) && metrics[metric] !== undefined) out[key] = { [metric]: metrics[metric] };
  }
  return out;
}

export const isFileKey = (key) => !key.includes('#');
export const isFunctionKey = (key) => key.includes('#');

/** Plafonds gelés d'un concept (`concept-2`, `concept-3`), {} si la base n'existe pas encore. */
export function readBaseline(name) {
  const file = path.join(BASELINES_DIR, `${name}.json`);
  return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {};
}

/** Clés triées, récursivement (sortie JSON déterministe). */
export function sortDeep(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return value;
  return Object.fromEntries(
    Object.keys(value)
      .sort()
      .map((k) => [k, sortDeep(value[k])]),
  );
}
