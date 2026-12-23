// Compare les mesures de performance au budget (config/perf-budget.json) et aux dernières mesures de main, écrit le
// tableau du résumé de job et échoue si un seuil est dépassé ou une mesure manque.
//
// Usage : node scripts/perf/perf-report.mjs [--budget config/perf-budget.json] [--main build/perf-main/perf-results.json]
//           [--out build/perf/perf-results.json] [--summary "$GITHUB_STEP_SUMMARY"] mesures1.json mesures2.json …
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { evaluate, machineFactor, toMarkdown } from './budget.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const args = process.argv.slice(2);
const files = [];
const opts = {};
for (let i = 0; i < args.length; i++) {
  if (args[i].startsWith('--')) opts[args[i].slice(2)] = args[++i];
  else files.push(args[i]);
}
const readJson = (f) => JSON.parse(fs.readFileSync(f, 'utf8'));

const budget = readJson(opts.budget ?? path.join(ROOT, 'config/perf-budget.json'));
const results = {};
for (const f of files) {
  if (!fs.existsSync(f)) {
    console.error(`::warning::mesures absentes : ${f}`);
    continue;
  }
  Object.assign(results, readJson(f));
}
let main = {};
if (opts.main && fs.existsSync(opts.main)) main = readJson(opts.main);

const rows = evaluate(budget, results, main);
const slowness = machineFactor(budget, results);
const machineNote = slowness > 1 ? `Machine ${Math.round((slowness - 1) * 100)} % plus lente que la référence : seuils des durées relevés d'autant.\n\n` : '';
const markdown = `## Performances de l'app native\n\n${toMarkdown(rows, { mainAvailable: Object.keys(main).length > 0 })}
${machineNote}Seuils : \`apps/native/config/perf-budget.json\` (ne peuvent que se resserrer). Lire et reproduire : \`apps/native/docs/performance.md\`.\n`;
console.log(markdown);
if (opts.summary) fs.appendFileSync(opts.summary, markdown);
if (opts.out) {
  fs.mkdirSync(path.dirname(opts.out), { recursive: true });
  fs.writeFileSync(opts.out, JSON.stringify(results, null, 2) + '\n');
}

const bad = rows.filter((r) => r.status !== 'ok');
for (const r of bad) {
  console.error(`::error::${r.name} : ${r.status === 'absent' ? 'mesure absente' : `${r.value} au-delà du seuil (${r.kind} ${r.limit})`}`);
}
process.exit(bad.length > 0 ? 1 : 0);
