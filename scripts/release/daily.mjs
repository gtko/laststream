import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export const RELEASE_HOUR_PARIS = 9;
const BUMPS = new Set(['auto', 'patch', 'minor', 'major']);

export function parisHour(date) {
  const hour = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Paris', hour: '2-digit', hourCycle: 'h23' }).format(date);
  return Number(hour);
}

export function parseDailyCron(cron) {
  const m = /^\s*(\d{1,2})\s+(\d{1,2})\s+\*\s+\*\s+\*\s*$/.exec(String(cron ?? ''));
  if (!m) throw new Error(`Cron inattendu : ${cron} (attendu « M H * * * »)`);
  const [minute, hour] = [Number(m[1]), Number(m[2])];
  if (minute > 59 || hour > 23) throw new Error(`Cron inattendu : ${cron}`);
  return { minute, hour };
}

export function slotMatches(cron, now = new Date()) {
  const { minute, hour } = parseDailyCron(cron);
  let planned = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), hour, minute);
  if (planned > now.getTime()) planned -= 24 * 3600 * 1000;
  return parisHour(new Date(planned)) === RELEASE_HOUR_PARIS;
}

const isReleaseCommit = (subject) => /^release: v\d/.test(String(subject ?? ''));

export function planRelease(entries, bump = 'auto') {
  if (!BUMPS.has(bump)) throw new Error(`bump invalide : ${bump} (auto, patch, minor ou major)`);
  const bySha = new Map();
  for (const e of entries) {
    if (!e || typeof e.sha !== 'string' || !e.sha) throw new Error(`Commit invalide : ${JSON.stringify(e)}`);
    if (isReleaseCommit(e.subject)) continue;
    const commit = bySha.get(e.sha) ?? { prs: [], direct: false };
    if (e.pr) commit.prs.push(e.pr);
    else commit.direct = true;
    bySha.set(e.sha, commit);
  }
  const prs = new Map();
  let counted = 0;
  for (const { prs: list, direct } of bySha.values()) {
    const kept = list.filter((pr) => !(pr.labels ?? []).includes('release:skip'));
    if (direct || kept.length) counted += 1;
    for (const pr of kept) prs.set(pr.number, pr);
  }
  if (!counted) {
    return { release: false, reason: bySha.size ? 'seulement des PR release:skip' : 'aucun commit depuis la dernière release', labels: '', prs: [] };
  }
  const kept = [...prs.values()].sort((a, b) => b.number - a.number);
  let labels;
  if (bump === 'auto') labels = [...new Set(kept.flatMap((pr) => pr.labels ?? []))].filter((l) => l.startsWith('release:'));
  else labels = bump === 'patch' ? [] : [`release:${bump}`];
  return {
    release: true,
    reason: `${counted} commit(s) à publier`,
    labels: labels.sort().join(','),
    prs: kept.map(({ number, title, author }) => ({ number, title, author })),
  };
}

function argValue(args, flag) {
  const i = args.indexOf(flag);
  const value = i >= 0 ? args[i + 1] : undefined;
  return value?.startsWith('--') ? undefined : value;
}

function readJsonl(file) {
  return readFileSync(file, 'utf8')
    .split('\n')
    .filter((line) => line.trim())
    .map((line) => JSON.parse(line));
}

function main([command, ...args]) {
  if (command === 'slot') {
    const now = argValue(args, '--now');
    return String(slotMatches(argValue(args, '--cron'), now ? new Date(now) : new Date()));
  }
  if (command === 'plan') {
    const file = argValue(args, '--commits');
    if (!file) throw new Error('Usage : daily.mjs plan --commits raw.jsonl [--bump auto|patch|minor|major]');
    return JSON.stringify(planRelease(readJsonl(file), argValue(args, '--bump') ?? 'auto'));
  }
  throw new Error('Usage : daily.mjs slot --cron "M H * * *" | plan --commits raw.jsonl');
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  try {
    process.stdout.write(`${main(process.argv.slice(2))}\n`);
  } catch (e) {
    console.error(e.message);
    process.exitCode = 1;
  }
}
