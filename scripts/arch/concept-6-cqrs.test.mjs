import test from 'node:test';

import { findQueriesThatWrite } from './helpers.mjs';
import { listRatchet, readRepoFile, sourceFiles } from './repo.mjs';

test('concept 6 (CQRS): queries and GET routes do not write', () => {
  const violations = [];
  for (const file of sourceFiles()) {
    if (!/^(services\/core\/src|services\/edge\/src)\//.test(file)) continue;
    for (const unit of findQueriesThatWrite(readRepoFile(file))) violations.push(`${file} :: ${unit}`);
  }
  listRatchet('cqrs-queries-that-write', 'Lectures qui écrivent (renommer en commande ou séparer lecture et écriture)', violations);
});
