/* Réseau DHT simulé sur 127.0.0.1 : un nœud d'amorçage, un « détenteur » qui annonce un faux torrent et sert ses métadonnées,
 * et notre nœud qui doit le retrouver, compter ses pairs, lire son nom et le reconnaître. Aucun accès à Internet. */
import test from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import { randomBytes } from 'node:crypto';
import DHT from 'bittorrent-dht';
import Protocol from 'bittorrent-protocol';
import utMetadata from 'ut_metadata';
import bencode from 'bencode';
import { createNode, fetchMetadata, lookupPeers, sampleInfohashes, scrapeTorrent, sha1 } from '../src/node.mjs';
import { crawl } from '../src/crawl.mjs';
import { verifyCopies } from '../src/search.mjs';

const listen = (dht) => new Promise((r) => dht.listen(0, '127.0.0.1', r));
const ready = (dht) => new Promise((r) => dht.once('ready', r));

async function network() {
  const info = { name: Buffer.from('Le.Film.Test.2024.FRENCH.1080p.WEB-DL.mkv'), length: 1_500_000_000, 'piece length': 262144, pieces: randomBytes(20) };
  const infoHash = sha1(bencode.encode(info));
  const torrentFile = bencode.encode({ info });

  // Détenteur : sert uniquement les métadonnées.
  const seeder = net.createServer((socket) => {
    const wire = new Protocol();
    socket.pipe(wire).pipe(socket);
    wire.use(utMetadata(torrentFile));
    wire.on('handshake', (hash) => wire.handshake(hash, randomBytes(20)));
    socket.on('error', () => undefined);
  });
  await new Promise((r) => seeder.listen(0, '127.0.0.1', r));

  const boot = new DHT({ bootstrap: false });
  await listen(boot);
  const bootAddr = `127.0.0.1:${boot.address().port}`;
  // Le nœud d'amorçage répond aussi à l'échantillonnage (BEP 51), que la bibliothèque ne sert pas d'elle-même.
  boot._rpc.on('query', (query, peer) => {
    if (String(query.q) === 'sample_infohashes') boot._rpc.response(peer, query, { id: boot._rpc.id, interval: 60, num: 1, samples: infoHash, nodes: Buffer.alloc(0) });
  });

  const holder = new DHT({ bootstrap: [bootAddr] });
  await listen(holder);
  await ready(holder);
  const ours = await createNode({ bootstrap: [bootAddr], host: '127.0.0.1' });
  const close = () => new Promise((r) => { seeder.close(); holder.destroy(() => ours.destroy(() => boot.destroy(r))); });
  return { infoHash, seeder, boot, holder, ours, close, announce: () => new Promise((r) => holder.announce(infoHash, seeder.address().port, r)) };
}

test('retrouver un torrent annoncé, compter ses pairs et lire son nom', async () => {
  const n = await network();
  try {
    await n.announce();
    const hex = n.infoHash.toString('hex');
    const peers = await lookupPeers(n.ours, hex, 3_000);
    assert.deepEqual(peers, [{ host: '127.0.0.1', port: n.seeder.address().port }]);

    const s = await scrapeTorrent(n.ours, hex, { ms: 3_000 });
    assert.equal(s.peers.length, 1);
    assert.equal(s.seeds, null, 'aucun nœud du réseau de test ne fournit BEP 33');
    assert.ok(s.firstPeerMs !== null && s.firstPeerMs < 3_000);

    const meta = await fetchMetadata(peers[0], hex, { timeoutMs: 3_000 });
    assert.deepEqual(meta, { name: 'Le.Film.Test.2024.FRENCH.1080p.WEB-DL.mkv', length: 1_500_000_000 });

    const [row] = await verifyCopies(n.ours, [{ infoHash: hex, name: 'x', langs: [] }], { ms: 3_000, meta: true });
    assert.equal(row.dhtPeers, 1);
    assert.equal(row.realName, meta.name);
    assert.equal(row.realSizeBytes, 1_500_000_000);
  } finally { await n.close(); }
});

test('un torrent inconnu ne donne aucun pair, et des métadonnées falsifiées sont refusées', async () => {
  const n = await network();
  try {
    await n.announce();
    assert.deepEqual(await lookupPeers(n.ours, 'f'.repeat(40), 1_500), []);
    await assert.rejects(fetchMetadata({ host: '127.0.0.1', port: n.seeder.address().port }, 'e'.repeat(40), { timeoutMs: 2_000 }));
  } finally { await n.close(); }
});

test('découverte : échantillonnage puis lecture et reconnaissance du film', async () => {
  const n = await network();
  try {
    await n.announce();
    const sample = await sampleInfohashes(n.ours, { host: '127.0.0.1', port: n.boot.address().port });
    assert.deepEqual(sample.samples, [n.infoHash.toString('hex')]);

    const found = [];
    const stats = await crawl({ dht: n.ours, durationMs: 2_500, onTorrent: (t) => found.push(t), sampleEveryMs: 20 });
    assert.equal(found.length, 1);
    assert.equal(found[0].title, 'Le Film Test');
    assert.equal(found[0].year, 2024);
    assert.deepEqual(found[0].langs, ['fr']);
    assert.equal(found[0].quality, '1080p');
    assert.equal(stats.videos, 1);
    assert.equal(stats.french, 1);
  } finally { await n.close(); }
});
