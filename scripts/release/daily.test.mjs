import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { parisHour, parseDailyCron, planRelease, slotMatches } from './daily.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const SUMMER = '0 7 * * *';
const WINTER = '0 8 * * *';

test('parisHour suit l’heure d’hiver et l’heure d’été', () => {
  assert.equal(parisHour(new Date('2026-12-12T08:00:00Z')), 9);
  assert.equal(parisHour(new Date('2026-07-01T07:00:00Z')), 9);
});

test('slotMatches : un seul des deux crons part chaque jour', () => {
  for (const day of ['2026-01-15', '2026-03-28', '2026-10-25', '2026-12-12']) {
    assert.equal(slotMatches(WINTER, new Date(`${day}T08:03:00Z`)), true, day);
    assert.equal(slotMatches(SUMMER, new Date(`${day}T07:03:00Z`)), false, day);
  }
  for (const day of ['2026-03-29', '2026-07-01', '2026-10-24']) {
    assert.equal(slotMatches(SUMMER, new Date(`${day}T07:03:00Z`)), true, day);
    assert.equal(slotMatches(WINTER, new Date(`${day}T08:03:00Z`)), false, day);
  }
});

test('slotMatches juge l’heure prévue du cron, pas le retard du run', () => {
  // Run d'hiver lancé avec 1 h 40 de retard : toujours retenu ; cron d'été lancé à 8 h 30 UTC : toujours écarté.
  assert.equal(slotMatches(WINTER, new Date('2026-12-12T09:40:00Z')), true);
  assert.equal(slotMatches(SUMMER, new Date('2026-12-12T08:30:00Z')), false);
  // Retard au-delà de minuit UTC : c'est le cron de la veille.
  assert.equal(slotMatches(WINTER, new Date('2026-12-13T00:10:00Z')), true);
});

test('parseDailyCron refuse ce qui n’est pas un cron quotidien', () => {
  assert.deepEqual(parseDailyCron('5 8 * * *'), { minute: 5, hour: 8 });
  assert.throws(() => parseDailyCron('0 8 * * 1'));
  assert.throws(() => parseDailyCron('0 24 * * *'));
  assert.throws(() => parseDailyCron(undefined));
});

const pr = (number, labels = []) => ({ number, title: `PR ${number}`, author: 'gtko', labels });

test('planRelease : rien depuis la dernière release → pas de release', () => {
  assert.equal(planRelease([]).release, false);
  assert.equal(planRelease([{ sha: 'a', subject: 'release: v1.0.300', pr: null }]).release, false);
});

test('planRelease : PR fusionnées → release, plus récentes d’abord, sans doublon', () => {
  const plan = planRelease([
    { sha: 'b', subject: 'Deux (#12)', pr: pr(12) },
    { sha: 'a', subject: 'Un (#11)', pr: pr(11) },
    { sha: 'a', subject: 'Un (#11)', pr: pr(11) },
  ]);
  assert.equal(plan.release, true);
  assert.deepEqual(plan.prs.map((p) => p.number), [12, 11]);
  assert.deepEqual(Object.keys(plan.prs[0]), ['number', 'title', 'author']);
  assert.equal(plan.labels, '');
});

test('planRelease : commit poussé sans PR → release « Maintenance »', () => {
  const plan = planRelease([{ sha: 'a', subject: 'fix', pr: null }]);
  assert.equal(plan.release, true);
  assert.deepEqual(plan.prs, []);
});

test('planRelease : release:skip écarte la PR, et seule elle ne déclenche rien', () => {
  assert.equal(planRelease([{ sha: 'a', subject: 'x', pr: pr(5, ['release:skip']) }]).release, false);
  const plan = planRelease([
    { sha: 'a', subject: 'x', pr: pr(5, ['release:skip']) },
    { sha: 'b', subject: 'y', pr: pr(6) },
  ]);
  assert.deepEqual(plan.prs.map((p) => p.number), [6]);
});

test('planRelease : labels release:* de toutes les PR du jour, ou bump forcé à la main', () => {
  const entries = [
    { sha: 'a', subject: 'x', pr: pr(5, ['release:minor', 'Feature']) },
    { sha: 'b', subject: 'y', pr: pr(6) },
  ];
  assert.equal(planRelease(entries).labels, 'release:minor');
  assert.equal(planRelease(entries, 'patch').labels, '');
  assert.equal(planRelease(entries, 'major').labels, 'release:major');
  assert.throws(() => planRelease(entries, 'huge'));
});

test('CLI : slot et plan', () => {
  const run = (...args) => execFileSync(process.execPath, [join(HERE, 'daily.mjs'), ...args], { encoding: 'utf8' }).trim();
  assert.equal(run('slot', '--cron', WINTER, '--now', '2026-12-12T08:05:00Z'), 'true');
  assert.equal(run('slot', '--cron', SUMMER, '--now', '2026-12-12T07:05:00Z'), 'false');
  const dir = mkdtempSync(join(tmpdir(), 'daily-'));
  const file = join(dir, 'raw.jsonl');
  writeFileSync(file, `${JSON.stringify({ sha: 'a', subject: 'x', pr: pr(7, ['release:minor']) })}\n`);
  const plan = JSON.parse(run('plan', '--commits', file));
  assert.equal(plan.release, true);
  assert.equal(plan.labels, 'release:minor');
});
