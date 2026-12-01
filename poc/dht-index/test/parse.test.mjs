import test from 'node:test';
import assert from 'node:assert/strict';
import { describeTorrent, parseName } from '../src/parse.mjs';
import { parseTorrentioStream } from '../src/sources.mjs';
import { bloomEstimate } from '../src/node.mjs';
import { parseArgs, summarize } from '../src/search.mjs';

test('film français avec année et qualité', () => {
  const p = parseName('Matrix.1999.FRENCH.BRRip.XviD.AC3-NoTag');
  assert.deepEqual({ title: p.title, year: p.year, kind: p.kind, quality: p.quality, langs: p.langs, cinema: p.cinema },
    { title: 'Matrix', year: 1999, kind: 'movie', quality: 'SD', langs: ['fr'], cinema: false });
});

test('épisode de série multi', () => {
  const p = parseName('Game.of.Thrones.S01E02.MULTi.1080p.BluRay.x264-GRP.mkv');
  assert.equal(p.title, 'Game of Thrones');
  assert.equal(p.kind, 'series');
  assert.deepEqual([p.season, p.episode], [1, 2]);
  assert.equal(p.quality, '1080p');
  assert.deepEqual(p.langs, ['multi']);
});

test('saison complète et copie cinéma', () => {
  assert.deepEqual([parseName('Lupin Saison 2 VOSTFR 720p').season, parseName('Lupin Saison 2 VOSTFR 720p').kind], [2, 'series']);
  const cam = parseName('Some.Movie.2026.TRUEFRENCH.HDCAM.x264');
  assert.equal(cam.cinema, true);
  assert.equal(parseName('Some.Movie.2026.1080p.WEB-DL').cinema, false);
});

test('un torrent sans gros fichier vidéo est écarté', () => {
  assert.equal(describeTorrent({ name: 'Album 2020', files: [{ path: 'a.mp3', length: 9e6 }] }).video, false);
  const d = describeTorrent({ name: 'Film.2020.1080p', files: [{ path: 'Film.2020.1080p.mkv', length: 4e9 }, { path: 'info.nfo', length: 100 }] });
  assert.equal(d.video, true);
  assert.equal(d.size, 4e9 + 100);
});

test('copie Torrentio : taille, sources, site, langues', () => {
  const c = parseTorrentioStream({ infoHash: 'AB'.repeat(20), title: 'Matrix (1999) MULTi 1080p BluRay x264-PopHD\n👤 54 💾 2.56 GB ⚙️ Torrent9\nMulti Audio / 🇫🇷' });
  assert.equal(c.infoHash, 'ab'.repeat(20));
  assert.equal(c.sizeBytes, 2_560_000_000);
  assert.equal(c.announcedSeeders, 54);
  assert.equal(c.site, 'Torrent9');
  assert.deepEqual(c.langs.sort(), ['fr', 'multi']);
});

test('estimation BEP 33 : filtre vide = 0, filtre peu rempli ≈ nombre inséré', () => {
  assert.equal(bloomEstimate(Buffer.alloc(256)), 0);
  assert.equal(bloomEstimate(Buffer.alloc(10)), null);
  const b = Buffer.alloc(256);
  for (let i = 0; i < 40; i++) { const bit = (i * 97) % 2048; b[bit >> 3] |= 1 << (bit & 7); } // 20 éléments × 2 bits
  const est = bloomEstimate(b);
  assert.ok(est >= 18 && est <= 22, String(est));
});

test('arguments et résumé', () => {
  assert.deepEqual(parseArgs(['the', 'matrix', '--max', '5', '--meta']), { opts: { max: '5', meta: true }, query: 'the matrix' });
  const s = summarize([
    { dhtPeers: 3, firstPeerMs: 400, seeds: 10, langs: ['fr'] },
    { dhtPeers: 0, firstPeerMs: null, seeds: null, langs: ['en'] },
    { dhtPeers: 1, firstPeerMs: 900, seeds: null, langs: ['fr', 'multi'] },
  ]);
  assert.deepEqual(s, { checked: 3, alive: 2, withSeedEstimate: 1, fastestFirstPeerMs: 400, medianFirstPeerMs: 900, langs: { fr: 2, multi: 1 } });
});
