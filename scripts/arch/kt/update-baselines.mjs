// Régénère les baselines Kotlin à partir de l'état du dépôt : scripts/arch/kt/baselines/concept-{1,4,5,6,7}.json (mesures
// exactes) et concept-8.json (planchers : chaque étage prend le max entre sa valeur enregistrée et la mesure, jamais moins).
// À lancer après avoir retiré de la dette : une violation nouvelle se corrige dans le code, jamais en l'ajoutant ici
// (ratchet-shrink-only.mjs refuse en PR toute entrée ajoutée).
// Usage : node scripts/arch/kt/update-baselines.mjs [concept-N.json …]   (sans argument : tous les fichiers)
import fs from 'node:fs';
import path from 'node:path';

import { KT_BASELINES_DIR, REPO_ROOT, loadKotlinSources, measureBaselines, measurePyramid, serializeBaseline } from './kt-helpers.mjs';

const PYRAMID_FILE = 'concept-8.json';
const dir = path.join(REPO_ROOT, KT_BASELINES_DIR);

/** Planchers : un étage ne redescend jamais sous sa valeur enregistrée. */
function pyramidFloors(file, measured) {
  const previous = fs.existsSync(file) ? (JSON.parse(fs.readFileSync(file, 'utf8')).floors ?? {}) : {};
  return Object.fromEntries(Object.entries(measured).map(([level, count]) => [level, Math.max(count, previous[level] ?? 0)]));
}

const sources = loadKotlinSources();
const outputs = measureBaselines(sources);
outputs[PYRAMID_FILE] = { floors: pyramidFloors(path.join(dir, PYRAMID_FILE), measurePyramid(sources)) };

const wanted = process.argv.slice(2);
const unknown = wanted.filter((f) => !(f in outputs));
if (unknown.length > 0) {
  console.error(`fichier inconnu : ${unknown.join(', ')} (attendus : ${Object.keys(outputs).join(', ')})`);
  process.exit(2);
}

fs.mkdirSync(dir, { recursive: true });
for (const [file, content] of Object.entries(outputs)) {
  if (wanted.length > 0 && !wanted.includes(file)) continue;
  fs.writeFileSync(path.join(dir, file), serializeBaseline(content));
  const counts = Object.entries(content).map(([key, value]) => `${key} : ${Array.isArray(value) ? value.length : Object.keys(value).length}`);
  console.log(`${KT_BASELINES_DIR}/${file} : ${counts.join(', ')}`);
}
