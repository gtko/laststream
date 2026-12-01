/* Du titre aux torrents. Le réseau DHT ne se cherche pas par titre : il ne connaît que des empreintes (infohash).
 * Il faut donc une étape qui donne les empreintes d'un film. Deux moyens ici :
 *  - Cinemeta (titre → identifiant IMDb) puis Torrentio sans clé (IMDb → copies), tous deux publics et sans compte ;
 *  - l'index local produit par `crawl.mjs` (fichier JSONL), cherché par titre. */
import { readFile } from 'node:fs/promises';
import { parseName } from './parse.mjs';

const UA = { 'user-agent': 'Mozilla/5.0' };
const FLAGS = { '🇫🇷': 'fr', '🇬🇧': 'en', '🇺🇸': 'en', '🇩🇪': 'de', '🇪🇸': 'es', '🇮🇹': 'it', '🇷🇺': 'ru', '🇯🇵': 'ja', '🇵🇹': 'pt', '🇧🇷': 'pt' };
const UNITS = { KB: 1e3, MB: 1e6, GB: 1e9, TB: 1e12 };

async function timed(work) {
  const t = Date.now();
  const value = await work();
  return { value, ms: Date.now() - t };
}

/** Titre → fiches candidates (IMDb), films et séries. */
export async function findTitles(query, { fetchFn = fetch, base = 'https://v3-cinemeta.strem.io' } = {}) {
  const one = async (type) => {
    const res = await fetchFn(`${base}/catalog/${type}/top/search=${encodeURIComponent(query)}.json`, { headers: UA });
    if (!res.ok) return [];
    const body = await res.json();
    return (body.metas ?? []).slice(0, 5).map((m) => ({ imdb: m.id, type, name: m.name, year: String(m.releaseInfo ?? m.year ?? '').slice(0, 4) }));
  };
  const { value, ms } = await timed(() => Promise.all([one('movie'), one('series')]));
  return { titles: value.flat().filter((t) => /^tt\d+$/.test(t.imdb)), ms };
}

/** Une copie de Torrentio → empreinte, nom, taille, sources annoncées, site d'origine, langues. */
export function parseTorrentioStream(s) {
  const lines = String(s.title ?? '').split('\n');
  const all = lines.join(' ');
  const size = /💾\s*([\d.]+)\s*(KB|MB|GB|TB)/u.exec(all);
  const seeders = /👤\s*(\d+)/u.exec(all);
  const site = /⚙️\s*([^\n👤💾]+)/u.exec(lines.find((l) => l.includes('⚙️')) ?? '');
  const p = parseName(lines[0] ?? '');
  const langs = new Set(p.langs);
  for (const [flag, lang] of Object.entries(FLAGS)) if (all.includes(flag)) langs.add(lang);
  if (/multi audio/i.test(all)) langs.add('multi');
  return {
    infoHash: String(s.infoHash).toLowerCase(),
    name: lines[0] ?? '',
    sizeBytes: size ? Math.round(Number(size[1]) * UNITS[size[2]]) : undefined,
    announcedSeeders: seeders ? Number(seeders[1]) : undefined,
    site: site ? site[1].trim() : undefined,
    quality: p.quality, cinema: p.cinema, langs: [...langs],
  };
}

/** IMDb → copies connues de Torrentio, sans clé de débrideur. `id` : `tt0133093` ou `tt0944947:1:1`. */
export async function torrentioCopies(id, { type, fetchFn = fetch, base = 'https://torrentio.strem.fun' } = {}) {
  const kind = type ?? (id.includes(':') ? 'series' : 'movie');
  const { value, ms } = await timed(async () => {
    const res = await fetchFn(`${base}/stream/${kind}/${id}.json`, { headers: UA });
    if (!res.ok) throw new Error(`Torrentio a répondu ${res.status}`);
    return res.json();
  });
  return { copies: (value.streams ?? []).filter((s) => s.infoHash).map(parseTorrentioStream), ms };
}

const norm = (s) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();

/** Cherche un titre dans l'index local produit par `crawl.mjs`. */
export async function localCopies(query, file) {
  let raw;
  try { raw = await readFile(file, 'utf8'); } catch { return []; }
  const q = norm(query);
  const out = [];
  for (const line of raw.split('\n')) {
    if (!line) continue;
    try {
      const t = JSON.parse(line);
      if (norm(t.title ?? '').includes(q)) out.push({ infoHash: t.infoHash, name: t.name, sizeBytes: t.size, quality: t.quality, cinema: t.cinema, langs: t.langs ?? [], site: 'index local' });
    } catch { /* ligne abîmée : ignorée */ }
  }
  return out;
}
