import test from 'node:test';

import { countRawColors, walkFiles } from './helpers.mjs';
import { REPO_ROOT, ceilingRatchet, readRepoFile } from './repo.mjs';

const TOKENS_FILE = 'apps/web/src/styles/styles.css';

test('thèmes : pas de nouvelle couleur en dur dans les CSS de apps/web (utiliser un jeton var(--…))', () => {
  const files = walkFiles(REPO_ROOT, 'apps/web/src', { extensions: ['.css'] });
  const counts = Object.fromEntries(files.map((f) => [f, countRawColors(readRepoFile(f), { tokensFile: f === TOKENS_FILE })]));
  ceilingRatchet('web-css-raw-colors', 'Couleurs en dur dans les CSS (par fichier)', counts, {
    hint: 'remplacer par un jeton de styles.css, par ex. var(--text) ou rgba(var(--ink-rgb), 0.1)',
  });
});
