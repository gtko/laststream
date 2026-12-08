// Concept 6 — CQRS & monolithe modulaire : une lecture n'écrit jamais.
// - méthodes nommées comme des requêtes (get*, list*, find*, count*, has*, load*, read*, search*, is*) : ni SQL d'écriture
//   ni appel d'une commande (this.create*, this.update*, this.delete*, this.save*, this.set*…) ;
// - routes GET : aucun SQL d'écriture ni appel de commande (create*, update*, delete*, save*, record*, mark*…).
// Une lecture qui doit écrire (compteur, cache) se renomme en commande (ex. recordView) et passe par POST.
// Le monolithe modulaire est vérifié par le concept 1 (carte des domaines) et la garde 3b (aucun cycle).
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
