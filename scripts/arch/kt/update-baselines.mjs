// Régénère les baselines Kotlin à partir de l'état du dépôt : scripts/arch/kt/baselines/concept-{1,4,5,6}.json.
// N'écrit que ces quatre fichiers. À lancer après avoir retiré de la dette : une violation nouvelle se corrige dans le
// code, jamais en l'ajoutant ici (ratchet-shrink-only.mjs refuse en PR toute entrée ajoutée).
// Usage : node scripts/arch/kt/update-baselines.mjs
import fs from 'node:fs';
import path from 'node:path';

import { KT_BASELINES_DIR, REPO_ROOT, loadKotlinSources, measureBaselines, serializeBaseline } from './kt-helpers.mjs';

const dir = path.join(REPO_ROOT, KT_BASELINES_DIR);
fs.mkdirSync(dir, { recursive: true });
for (const [file, content] of Object.entries(measureBaselines(loadKotlinSources()))) {
  fs.writeFileSync(path.join(dir, file), serializeBaseline(content));
  const counts = Object.entries(content).map(([key, value]) => `${key} : ${Array.isArray(value) ? value.length : 0} entrée(s)`);
  console.log(`${KT_BASELINES_DIR}/${file} : ${counts.join(', ')}`);
}
