// Thèmes : les couleurs de l'app web passent par les jetons de apps/web/src/styles/styles.css (:root).
// Une couleur écrite en dur ne suit pas le thème choisi : chaque feuille a un plafond qui ne peut que baisser.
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
