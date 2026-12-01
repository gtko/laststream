/* Accès au réseau DHT (BEP 5), lecture des métadonnées auprès des pairs (BEP 9) et échantillonnage (BEP 51).
 * Ce module ne télécharge ni ne partage aucun contenu : il lit des noms et des tailles de fichiers, et compte des pairs.
 * Il n'annonce jamais notre adresse comme source d'un torrent (pas d'`announce_peer`). */
import { createHash, randomBytes } from 'node:crypto';
import net from 'node:net';
import DHT from 'bittorrent-dht';
import Protocol from 'bittorrent-protocol';
import utMetadata from 'ut_metadata';
import bencode from 'bencode';

export const PUBLIC_BOOTSTRAP = ['router.bittorrent.com:6881', 'dht.transmissionbt.com:6881', 'router.utorrent.com:6881'];

const text = (v) => Buffer.from(v ?? []).toString('utf8');
export const sha1 = (buf) => createHash('sha1').update(buf).digest();

/** Nœud DHT prêt à l'emploi. `bootstrap: false` pour un réseau de test local. */
export function createNode({ bootstrap = PUBLIC_BOOTSTRAP, port = 0, host } = {}) {
  const dht = new DHT({ bootstrap });
  return new Promise((resolve, reject) => {
    dht.once('error', reject);
    dht.listen(port, host, () => {
      if (bootstrap === false || (Array.isArray(bootstrap) && bootstrap.length === 0)) return resolve(dht);
      const timer = setTimeout(() => resolve(dht), 15_000);
      dht.once('ready', () => { clearTimeout(timer); resolve(dht); });
    });
  });
}

/**
 * Pairs d'un torrent connus du réseau, collectés pendant `ms`. C'est un minimum : chaque nœud ne renvoie qu'un extrait.
 * @returns {Promise<{host:string, port:number}[]>}
 */
export function lookupPeers(dht, infoHash, ms = 8_000) {
  const hex = Buffer.isBuffer(infoHash) ? infoHash.toString('hex') : String(infoHash).toLowerCase();
  const seen = new Map();
  return new Promise((resolve) => {
    const onPeer = (peer, hash) => {
      if (Buffer.from(hash).toString('hex') !== hex) return;
      seen.set(peer.host + ':' + peer.port, { host: peer.host, port: peer.port });
    };
    const done = () => { clearTimeout(timer); dht.removeListener('peer', onPeer); resolve([...seen.values()]); };
    const timer = setTimeout(done, ms);
    dht.on('peer', onPeer);
    dht.lookup(hex, () => setTimeout(done, 250));
  });
}

/**
 * Métadonnées d'un torrent demandées à un pair (nom, fichiers, tailles). Aucune donnée du contenu n'est échangée.
 * @returns {Promise<{name:string, length?:number, files?:{path:string,length:number}[]}>}
 */
export function fetchMetadata(peer, infoHash, { timeoutMs = 8_000 } = {}) {
  const hash = Buffer.isBuffer(infoHash) ? infoHash : Buffer.from(infoHash, 'hex');
  return new Promise((resolve, reject) => {
    const socket = net.connect({ host: peer.host, port: peer.port });
    const wire = new Protocol();
    let settled = false;
    const finish = (err, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      socket.destroy();
      wire.destroy();
      err ? reject(err) : resolve(value);
    };
    const timer = setTimeout(() => finish(new Error('délai dépassé')), timeoutMs);
    socket.on('error', finish).on('close', () => finish(new Error('connexion fermée')));
    socket.pipe(wire).pipe(socket);
    wire.use(utMetadata());
    wire.ut_metadata.on('metadata', (torrent) => {
      try {
        const info = bencode.decode(torrent).info;
        if (!sha1(bencode.encode(info)).equals(hash)) return finish(new Error('métadonnées falsifiées'));
        const meta = { name: text(info['name.utf-8'] ?? info.name) };
        if (Array.isArray(info.files)) meta.files = info.files.map((f) => ({ path: (f['path.utf-8'] ?? f.path ?? []).map(text).join('/'), length: Number(f.length) || 0 }));
        else meta.length = Number(info.length) || 0;
        finish(null, meta);
      } catch (err) { finish(err); }
    });
    wire.ut_metadata.on('warning', () => undefined);
    wire.on('handshake', () => wire.ut_metadata.fetch());
    wire.on('error', finish);
    socket.once('connect', () => wire.handshake(hash, randomBytes(20), { dht: true }));
  });
}

/** Essaie plusieurs pairs l'un après l'autre jusqu'à obtenir les métadonnées. */
export async function fetchMetadataFromAny(peers, infoHash, opts = {}) {
  let last = new Error('aucun pair');
  for (const peer of peers.slice(0, opts.maxPeers ?? 6)) {
    try { return await fetchMetadata(peer, infoHash, opts); } catch (err) { last = err; }
  }
  throw last;
}

function compactNodes(buf) {
  const out = [];
  const b = Buffer.from(buf ?? []);
  for (let i = 0; i + 26 <= b.length; i += 26) {
    const port = b.readUInt16BE(i + 24);
    if (port > 0) out.push({ id: b.subarray(i, i + 20), host: `${b[i + 20]}.${b[i + 21]}.${b[i + 22]}.${b[i + 23]}`, port });
  }
  return out;
}

/**
 * BEP 51 : demande à un nœud un échantillon des torrents qu'il connaît.
 * @returns {Promise<{samples:string[], nodes:{host:string,port:number}[], total?:number}>}
 */
export function sampleInfohashes(dht, node, target = randomBytes(20)) {
  return new Promise((resolve) => {
    dht._rpc.query({ host: node.host, port: node.port }, { q: 'sample_infohashes', a: { target } }, (err, reply) => {
      const r = reply?.r;
      if (err || !r) return resolve({ samples: [], nodes: [] });
      const raw = Buffer.from(r.samples ?? []);
      const samples = [];
      for (let i = 0; i + 20 <= raw.length; i += 20) samples.push(raw.subarray(i, i + 20).toString('hex'));
      resolve({ samples, nodes: compactNodes(r.nodes), ...(typeof r.num === 'number' ? { total: r.num } : {}) });
    });
  });
}

/** Estimation d'un nombre d'éléments à partir d'un filtre de Bloom BEP 33 (256 octets, 2 fonctions de hachage). */
export function bloomEstimate(bloom) {
  const b = Buffer.from(bloom ?? []);
  if (b.length !== 256) return null;
  const m = 256 * 8;
  let zeros = 0;
  for (const byte of b) for (let i = 0; i < 8; i++) if (!(byte & (1 << i))) zeros += 1;
  if (zeros === m) return 0;
  const c = Math.min(m - 1, zeros);
  return Math.round(Math.log(c / m) / (2 * Math.log(1 - 1 / m)));
}

function decodePeers(values) {
  const out = [];
  for (const v of values ?? []) {
    const b = Buffer.from(v);
    if (b.length !== 6) continue;
    const port = b.readUInt16BE(4);
    if (port > 0) out.push({ host: `${b[0]}.${b[1]}.${b[2]}.${b[3]}`, port });
  }
  return out;
}

/**
 * Un seul parcours du réseau pour un torrent : pairs joignables, et estimation des seeds et des leechs (BEP 33) quand
 * des nœuds la fournissent. `seeds` et `leechs` valent `null` si aucun nœud visité ne connaît cette extension.
 * @returns {Promise<{peers:{host:string,port:number}[], seeds:number|null, leechs:number|null, nodes:number, scrapeNodes:number, firstPeerMs:number|null, ms:number}>}
 */
export function scrapeTorrent(dht, infoHash, { ms = 8_000 } = {}) {
  const hash = Buffer.isBuffer(infoHash) ? infoHash : Buffer.from(String(infoHash), 'hex');
  const started = Date.now();
  const peers = new Map();
  const seedBloom = Buffer.alloc(256);
  const leechBloom = Buffer.alloc(256);
  let scrapeNodes = 0;
  let nodes = 0;
  let firstPeerMs = null;
  let finished = false;
  return new Promise((resolve) => {
    const done = () => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      resolve({
        peers: [...peers.values()],
        seeds: scrapeNodes ? bloomEstimate(seedBloom) : null,
        leechs: scrapeNodes ? bloomEstimate(leechBloom) : null,
        nodes, scrapeNodes, firstPeerMs, ms: Date.now() - started,
      });
    };
    const timer = setTimeout(done, ms);
    const onreply = (message) => {
      if (finished) return false;
      const r = message?.r;
      if (!r) return true;
      nodes += 1;
      for (const p of decodePeers(r.values)) {
        if (firstPeerMs === null) firstPeerMs = Date.now() - started;
        peers.set(p.host + ':' + p.port, p);
      }
      const sd = Buffer.from(r.BFsd ?? []);
      const pe = Buffer.from(r.BFpe ?? []);
      if (sd.length === 256 && pe.length === 256) {
        scrapeNodes += 1;
        for (let i = 0; i < 256; i++) { seedBloom[i] |= sd[i]; leechBloom[i] |= pe[i]; }
      }
      return true;
    };
    dht._rpc.closest(hash, { q: 'get_peers', a: { id: dht._rpc.id, info_hash: hash, scrape: 1 } }, onreply, done);
  });
}
