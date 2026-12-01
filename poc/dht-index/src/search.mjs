#!/usr/bin/env node
/* Taper un titre, voir les sources présentes sur le réseau DHT, avec les temps de réponse.
 *   node src/search.mjs "the matrix"
 *   node src/search.mjs "game of thrones" --episode 1:1
 *   node src/search.mjs --imdb tt0133093 --max 20 --meta
 * Options : --max N (copies vérifiées, 12 par défaut) · --seconds S (attente DHT par copie, 6) · --lang fr (filtre)
 *           --meta (lit le vrai nom et la vraie taille auprès d'un pair) · --index fichier.jsonl · --json */
import { pathToFileURL } from 'node:url';
import { createNode, fetchMetadataFromAny, scrapeTorrent } from './node.mjs';
import { findTitles, localCopies, torrentioCopies } from './sources.mjs';

const FLAGS_WITH_VALUE = new Set(['imdb', 'max', 'seconds', 'lang', 'index', 'episode', 'type', 'parallel']);

export function parseArgs(argv) {
  const opts = {}; const words = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) { words.push(a); continue; }
    const key = a.slice(2);
    if (FLAGS_WITH_VALUE.has(key)) opts[key] = argv[++i]; else opts[key] = true;
  }
  return { opts, query: words.join(' ').trim() };
}

const human = (n) => (n == null ? '' : n >= 1e9 ? (n / 1e9).toFixed(2) + ' Go' : Math.round(n / 1e6) + ' Mo');

/** Vérifie des copies sur le DHT, `parallel` à la fois. */
export async function verifyCopies(dht, copies, { ms = 6_000, parallel = 4, meta = false } = {}) {
  const rows = new Array(copies.length);
  let next = 0;
  const worker = async () => {
    while (next < copies.length) {
      const i = next++;
      const c = copies[i];
      const s = await scrapeTorrent(dht, c.infoHash, { ms });
      const row = { ...c, dhtPeers: s.peers.length, seeds: s.seeds, leechs: s.leechs, firstPeerMs: s.firstPeerMs, dhtMs: s.ms, nodes: s.nodes };
      if (meta && s.peers.length) {
        const t = Date.now();
        try {
          const m = await fetchMetadataFromAny(s.peers, c.infoHash, { timeoutMs: 6_000, maxPeers: 4 });
          row.realName = m.name;
          row.realSizeBytes = m.files ? m.files.reduce((n, f) => n + f.length, 0) : m.length;
          row.metaMs = Date.now() - t;
        } catch { row.metaMs = null; }
      }
      rows[i] = row;
    }
  };
  await Promise.all(Array.from({ length: Math.min(parallel, copies.length) }, worker));
  return rows;
}

/** Résumé chiffré d'une recherche. */
export function summarize(rows) {
  const alive = rows.filter((r) => r.dhtPeers > 0);
  const firsts = alive.map((r) => r.firstPeerMs).filter((n) => n != null).sort((a, b) => a - b);
  const langs = {};
  for (const r of alive) for (const l of r.langs ?? []) langs[l] = (langs[l] ?? 0) + 1;
  return {
    checked: rows.length,
    alive: alive.length,
    withSeedEstimate: rows.filter((r) => r.seeds != null).length,
    fastestFirstPeerMs: firsts[0] ?? null,
    medianFirstPeerMs: firsts.length ? firsts[Math.floor(firsts.length / 2)] : null,
    langs,
  };
}

async function main() {
  const { opts, query } = parseArgs(process.argv.slice(2));
  if (!query && !opts.imdb) { console.error('Usage : node src/search.mjs "titre" [--episode S:E] [--max 12] [--meta] [--lang fr]'); process.exit(2); }
  const timings = {};
  const total = Date.now();

  let id = opts.imdb; let label = opts.imdb; let type = opts.type;
  if (!id) {
    const found = await findTitles(query);
    timings['Titre → fiche (Cinemeta)'] = found.ms;
    if (!found.titles.length) { console.error('Aucune fiche trouvée pour ce titre.'); process.exit(1); }
    const pick = found.titles.find((t) => !opts.type || t.type === opts.type) ?? found.titles[0];
    id = pick.imdb; type = pick.type; label = `${pick.name} (${pick.year}) · ${pick.imdb}`;
    if (!opts.json) {
      console.error(`Fiche retenue : ${label}`);
      const others = found.titles.filter((t) => t !== pick).slice(0, 4).map((t) => `${t.name} (${t.year}) --imdb ${t.imdb}`);
      if (others.length) console.error('Autres fiches : ' + others.join(' · '));
    }
  }
  if (type === 'series' && !id.includes(':')) id += ':' + (opts.episode ?? '1:1');

  const t = await torrentioCopies(id, { type });
  timings['Fiche → copies (Torrentio sans clé)'] = t.ms;
  let copies = t.copies;
  if (opts.index && query) copies = copies.concat((await localCopies(query, opts.index)).filter((c) => !copies.some((x) => x.infoHash === c.infoHash)));
  const known = copies.length;
  if (opts.lang) copies = copies.filter((c) => c.langs.includes(opts.lang) || c.langs.includes('multi'));
  copies = copies.slice(0, Number(opts.max ?? 12));
  if (!copies.length) { console.error(`Aucune copie${opts.lang ? ' dans cette langue' : ''} (${known} connues au total).`); process.exit(1); }

  if (!opts.json) console.error(`${known} copies connues, ${copies.length} vérifiées sur le réseau DHT…`);
  const boot = Date.now();
  const dht = await createNode();
  timings['Connexion au réseau DHT'] = Date.now() - boot;
  const check = Date.now();
  const rows = await verifyCopies(dht, copies, { ms: Number(opts.seconds ?? 6) * 1000, parallel: Number(opts.parallel ?? 4), meta: opts.meta === true });
  timings['Vérification des copies sur le DHT'] = Date.now() - check;
  timings.Total = Date.now() - total;
  dht.destroy();

  const summary = summarize(rows);
  if (opts.json) { console.log(JSON.stringify({ title: label, id, known, summary, timings, rows }, null, 2)); process.exit(0); }
  console.table(rows.map((r) => ({
    copie: (r.realName ?? r.name).slice(0, 58),
    qualité: r.quality + (r.cinema ? ' (cinéma)' : ''),
    langues: (r.langs ?? []).join(','),
    taille: human(r.realSizeBytes ?? r.sizeBytes),
    site: r.site ?? '',
    'sources annoncées': r.announcedSeeders ?? '',
    'pairs DHT': r.dhtPeers,
    'seeds (est.)': r.seeds ?? '?',
    'leechs (est.)': r.leechs ?? '?',
    '1er pair (ms)': r.firstPeerMs ?? '',
    ...(opts.meta ? { 'nom lu (ms)': r.metaMs ?? '' } : {}),
  })));
  console.log(`\n${summary.alive} copie(s) sur ${summary.checked} ont au moins un pair joignable.`);
  if (summary.fastestFirstPeerMs != null) console.log(`Premier pair trouvé en ${summary.fastestFirstPeerMs} ms au mieux, ${summary.medianFirstPeerMs} ms en médiane.`);
  console.log('Langues des copies vivantes : ' + (Object.entries(summary.langs).map(([l, n]) => `${l} ${n}`).join(', ') || 'non indiquées'));
  console.log('\nTemps (ms)');
  console.table(timings);
  process.exit(0);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) await main();
