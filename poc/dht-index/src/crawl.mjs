#!/usr/bin/env node
/* Découverte : écoute le réseau DHT pendant N minutes, relève les torrents qui y circulent, lit leur nom auprès d'un pair,
 * et écrit une ligne par torrent vidéo reconnu. Sert à mesurer le débit et le taux de reconnaissance, rien de plus.
 *   node src/crawl.mjs --minutes 10 --out resultats.jsonl */
import { createWriteStream } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { createNode, fetchMetadataFromAny, lookupPeers, sampleInfohashes } from './node.mjs';
import { describeTorrent } from './parse.mjs';

const arg = (name, fallback) => { const i = process.argv.indexOf('--' + name); return i > 0 ? process.argv[i + 1] : fallback; };

/**
 * @param {{dht:any, durationMs:number, onTorrent?:(t:object)=>void, concurrency?:number, sampleEveryMs?:number, log?:(s:string)=>void}} o
 */
export async function crawl({ dht, durationMs, onTorrent, concurrency = 16, sampleEveryMs = 50, log }) {
  const stats = { nodesAsked: 0, hashesSeen: 0, viaSample: 0, viaTraffic: 0, metadataOk: 0, metadataFailed: 0, videos: 0, french: 0, cinema: 0 };
  const seen = new Set();
  const queue = [];
  const nodes = [];
  const knownNodes = new Set();
  let active = 0;
  let stopped = false;

  const addNode = (n) => {
    const key = n.host + ':' + n.port;
    if (knownNodes.has(key) || knownNodes.size > 200_000) return;
    knownNodes.add(key);
    nodes.push(n);
  };
  const addHash = (hex, peer, via) => {
    if (seen.has(hex)) return;
    seen.add(hex);
    stats.hashesSeen += 1;
    stats[via] += 1;
    if (queue.length < 5_000) queue.push({ hex, peer });
    pump();
  };
  const work = async ({ hex, peer }) => {
    try {
      const peers = peer ? [peer] : await lookupPeers(dht, hex, 6_000);
      const meta = await fetchMetadataFromAny(peers, hex, { timeoutMs: 6_000 });
      stats.metadataOk += 1;
      const d = describeTorrent(meta);
      if (!d.video) return;
      stats.videos += 1;
      if (d.langs.includes('fr') || d.langs.includes('multi')) stats.french += 1;
      if (d.cinema) stats.cinema += 1;
      onTorrent?.({ infoHash: hex, name: meta.name, peers: peers.length, ...d });
    } catch { stats.metadataFailed += 1; }
  };
  function pump() {
    while (!stopped && active < concurrency && queue.length) {
      active += 1;
      work(queue.shift()).finally(() => { active -= 1; pump(); });
    }
  }

  // 1. Trafic reçu : les autres clients nous demandent des torrents ou nous annoncent qu'ils en ont un.
  const onAnnounce = (peer, hash) => addHash(Buffer.from(hash).toString('hex'), { host: peer.host, port: peer.port }, 'viaTraffic');
  const onQuery = (query) => {
    if (String(query.q) === 'get_peers' && query.a?.info_hash?.length === 20) addHash(Buffer.from(query.a.info_hash).toString('hex'), null, 'viaTraffic');
  };
  dht.on('announce', onAnnounce);
  dht._rpc.on('query', onQuery);

  // 2. Échantillonnage actif (BEP 51) : on demande aux nœuds ce qu'ils connaissent.
  for (const n of dht.toJSON().nodes) addNode(n);
  const end = Date.now() + durationMs;
  let lastLog = Date.now();
  while (Date.now() < end) {
    const node = nodes.shift();
    if (node) {
      stats.nodesAsked += 1;
      void sampleInfohashes(dht, node).then((res) => {
        for (const n of res.nodes) addNode(n);
        for (const hex of res.samples) addHash(hex, null, 'viaSample');
      });
    } else for (const n of dht.toJSON().nodes) { knownNodes.delete(n.host + ':' + n.port); addNode(n); }
    await new Promise((r) => setTimeout(r, node ? sampleEveryMs : 500));
    if (log && Date.now() - lastLog > 30_000) { lastLog = Date.now(); log(JSON.stringify(stats)); }
  }
  const drainUntil = Date.now() + 8_000;
  while (active > 0 && Date.now() < drainUntil) await new Promise((r) => setTimeout(r, 100));
  stopped = true;
  dht.removeListener('announce', onAnnounce);
  dht._rpc.removeListener('query', onQuery);
  return stats;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const minutes = Number(arg('minutes', '5'));
  const outPath = arg('out', 'resultats.jsonl');
  const out = createWriteStream(outPath, { flags: 'a' });
  console.error(`Connexion au réseau DHT… (écoute de ${minutes} min, résultats dans ${outPath})`);
  const dht = await createNode({ port: Number(arg('port', '0')) });
  const stats = await crawl({ dht, durationMs: minutes * 60_000, onTorrent: (t) => out.write(JSON.stringify(t) + '\n'), log: (s) => console.error(s) });
  out.end();
  dht.destroy();
  const perHour = (n) => Math.round((n / minutes) * 60);
  console.log('\nBilan');
  console.table({
    'Nœuds interrogés': stats.nodesAsked,
    'Torrents aperçus': stats.hashesSeen,
    '  dont par échantillonnage': stats.viaSample,
    '  dont par le trafic reçu': stats.viaTraffic,
    'Noms lus': stats.metadataOk,
    'Lectures échouées': stats.metadataFailed,
    'Vidéos reconnues': stats.videos,
    '  dont en français ou multi': stats.french,
    '  dont copies cinéma (cam, screener)': stats.cinema,
    'Vidéos par heure (extrapolé)': perHour(stats.videos),
  });
  process.exit(0);
}
