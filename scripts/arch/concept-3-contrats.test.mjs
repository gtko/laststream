// Concept 3 — Design by Contract : tout le code est typé ; les types sont les contrats vérifiés par le compilateur.
import test from 'node:test';

import { listRatchet, sourceFiles } from './repo.mjs';

test('concept 3 (contrats): no new JavaScript source file in apps/web/src (write TypeScript)', () => {
  const jsFiles = sourceFiles().filter((f) => f.startsWith('apps/web/src/') && /\.[cm]?jsx?$/.test(f));
  listRatchet('web-js-files', 'Fichiers JavaScript dans apps/web/src (écrire en .ts)', jsFiles);
});
