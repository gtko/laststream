import assert from 'node:assert/strict';
import { test } from 'node:test';

import { evaluate, findBudgetLoosening, formatValue, machineFactor, roundLike, toMarkdown } from './budget.mjs';

const budget = (metrics) => ({ metrics });

test('un seuil max ne peut que baisser, un min que monter', () => {
  const before = budget({ a: { max: 10 }, b: { min: 50 }, c: { max: 5 } });
  assert.deepEqual(findBudgetLoosening(before, budget({ a: { max: 9 }, b: { min: 55 }, c: { max: 5 } })), []);
  const v = findBudgetLoosening(before, budget({ a: { max: 11 }, b: { min: 40 } }));
  assert.equal(v.length, 3);
  assert.match(v[0], /a : max relevé/);
  assert.match(v[1], /b : min abaissé/);
  assert.match(v[2], /c : seuil supprimé/);
});

test('changer le sens d’un seuil est un relâchement ; ajouter une métrique est libre', () => {
  assert.equal(findBudgetLoosening(budget({ a: { max: 1 } }), budget({ a: { min: 0 } })).length, 1);
  assert.deepEqual(findBudgetLoosening(budget({}), budget({ n: { max: 1 } })), []);
});

test('évaluation : dépassement, absence, écart à main, seuil resserrable', () => {
  const b = budget({
    size: { max: 100, unit: 'octets', margin: 0.02 },
    fps: { min: 55, unit: 'i/s' },
    gone: { max: 1 },
    opt: { max: 1, optional: true },
    roomy: { max: 100, unit: 'ms', margin: 0.1 },
  });
  const rows = evaluate(b, { size: 101, fps: 60, roomy: 50 }, { size: 90 });
  const by = Object.fromEntries(rows.map((r) => [r.name, r]));
  assert.equal(by.size.status, 'dépassé');
  assert.ok(Math.abs(by.size.delta - 11 / 90) < 1e-9);
  assert.equal(by.fps.status, 'ok');
  assert.equal(by.gone.status, 'absent');
  assert.equal(by.opt.status, 'ok');
  assert.equal(by.roomy.suggestion, 55);
  assert.equal(by.fps.suggestion, undefined);
});

test('formats et arrondis', () => {
  assert.equal(formatValue(54_467_200, 'octets'), '54.47 Mo');
  assert.equal(formatValue(9.78, 'ms'), '9.8 ms');
  assert.equal(formatValue(963, 'ms'), '963 ms');
  assert.equal(formatValue(undefined, 'ms'), '—');
  assert.equal(roundLike(54_467_201, 'octets'), 54_468_000);
  const md = toMarkdown(evaluate(budget({ x: { max: 2, label: 'X' } }), { x: 1.9 }), { mainAvailable: false });
  assert.match(md, /\| ✅ \| X `x` \| 1.90 \| ≤ 2 \| — \| — \|/);
});

test('machine plus lente : seuils des durées relevés d’autant, jamais tailles ni recompositions', () => {
  const b = {
    machine: { metric: 'ref', reference: 10, maxFactor: 1.5 },
    metrics: { t: { unit: 'ms', max: 100 }, taille: { unit: 'octets', max: 100 }, n: { unit: '', max: 1 } },
  };
  const status = (results) => evaluate(b, results).map((r) => r.status);
  assert.deepEqual(status({ ref: 10, t: 110, taille: 110, n: 1 }), ['dépassé', 'dépassé', 'ok']);
  assert.deepEqual(status({ ref: 12, t: 110, taille: 110, n: 1.1 }), ['ok', 'dépassé', 'dépassé']);
  assert.deepEqual(status({ ref: 12, t: 121, taille: 1, n: 1 })[0], 'dépassé');
  assert.equal(machineFactor(b, { ref: 40 }), 1.5);
  assert.equal(machineFactor(b, { ref: 5 }), 1);
  assert.equal(machineFactor(b, {}), 1);
  assert.equal(machineFactor(budget({}), { ref: 40 }), 1);
});

test('la tolérance aux machines lentes ne peut que se resserrer', () => {
  const m = (reference, maxFactor) => ({ machine: { metric: 'ref', reference, maxFactor }, metrics: {} });
  assert.deepEqual(findBudgetLoosening(m(10, 1.5), m(10, 1.4)), []);
  assert.equal(findBudgetLoosening(m(10, 1.5), m(10, 1.6)).length, 1);
  assert.equal(findBudgetLoosening(m(10, 1.5), m(9, 1.5)).length, 1);
  assert.equal(findBudgetLoosening(budget({}), m(10, 1.5)).length, 1);
});
