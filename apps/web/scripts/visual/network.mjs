import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { catalogResponse, posterBuffer } from '../../../site/guides-capture/mock-catalog.mjs';

const FONTS = resolve(import.meta.dirname, '..', '..', '..', 'site', 'public', 'assets', 'fonts');
const FONT_CSS_HOST = 'fonts.googleapis.com';
const FONT_FILE_HOST = 'fonts.local.test';

const FONT_FACES = [
  ['Host Grotesk', 400, 'host-latin-var.woff2'],
  ['Host Grotesk', 500, 'host-latin-var.woff2'],
  ['Host Grotesk', 600, 'host-latin-var.woff2'],
  ['Host Grotesk', 700, 'host-latin-var.woff2'],
  ['Host Grotesk', 800, 'host-latin-var.woff2'],
];
const FONT_CSS = FONT_FACES.map(([family, weight, file]) =>
  `@font-face{font-family:'${family}';font-style:normal;font-weight:${weight};font-display:block;src:url(https://${FONT_FILE_HOST}/${file}) format('woff2')}`,
).join('\n');

const DEMO_FILMS = {
  133701: { title: 'Tears of Steel', runtime: 12, date: '2012-09-26', overview: 'Court métrage libre du Blender Studio.' },
  891761: { title: 'Sprite Fright', runtime: 10, date: '2021-10-29', overview: 'Court métrage libre du Blender Studio.' },
};

function demoFilmDetail(id) {
  const f = DEMO_FILMS[id];
  return {
    id: Number(id), title: f.title, original_title: f.title, overview: f.overview, release_date: f.date, runtime: f.runtime,
    poster_path: `/scifi-${id}.jpg`, backdrop_path: `/scifi-${id}-fond.jpg`, vote_average: 7, vote_count: 100,
    genres: [{ id: 878, name: 'Science-Fiction' }], original_language: 'en', imdb_id: `tt9${id}`,
    credits: { cast: [], crew: [] }, videos: { results: [] }, images: { logos: [], posters: [], backdrops: [] },
    release_dates: { results: [{ iso_3166_1: 'FR', release_dates: [{ certification: '', type: 3 }] }] },
    external_ids: { imdb_id: `tt9${id}` }, keywords: { keywords: [] }, recommendations: { results: [] }, similar: { results: [] },
  };
}

function withoutTrailers(body) {
  if (!body || typeof body !== 'object') return body;
  if (body.videos) return { ...body, videos: { results: [] } };
  if (Array.isArray(body.results) && body.results.some((r) => r && r.type === 'Trailer')) return { ...body, results: [] };
  return body;
}

export function makeDemoClip(dir) {
  const out = join(dir, 'demo-clip.webm');
  if (existsSync(out)) return out;
  const r = spawnSync('ffmpeg', ['-y', '-loglevel', 'error',
    '-f', 'lavfi', '-i', 'color=c=0x1d2a3a:s=640x360:r=24:d=20',
    '-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo',
    '-t', '20', '-c:v', 'libvpx-vp9', '-b:v', '80k', '-c:a', 'libopus', '-shortest', out], { encoding: 'utf8' });
  return r.status === 0 ? out : null;
}

const TV_NAMES = ['TF1', 'France 2', 'France 3', 'Canal+', 'France 5', 'M6', 'Arte', 'C8'];
const TV_CATS = ['Généraliste', 'Info', 'Cinéma', 'Jeunesse', 'Documentaire', 'Sport', 'Musique', 'Info'];
const TV_CHANNELS = TV_NAMES.map((name, i) => ({
  id: `vis-${i + 1}`, name, logo: '', group: TV_CATS[i], cat: TV_CATS[i], source: 'tnt', fast: false, url: '', sig: null,
  epgId: `vis-${i + 1}.fr`, flaky: false, country: 'FR', countryName: 'France', direct: true,
}));

function tvEpg(p) {
  const ids = String(p.ids || '').split(',').filter(Boolean);
  const from = Math.floor(Number(p.from) / 1800) * 1800;
  const to = Math.min(Number(p.to), from + 12 * 3600);
  const out = [];
  ids.forEach((channelId, c) => {
    for (let t = from, n = 0; t < to; t += 1800, n++) {
      out.push({ channelId, start: t, stop: t + 1800, title: `Programme ${c + 1}.${n + 1}`, category: TV_CATS[c % TV_CATS.length], desc: 'Programme inventé pour les tests visuels.', icon: '' });
    }
  });
  return out;
}

function tvResponse(pathname, searchParams) {
  const m = /\/lt\/tv\/(channels|facets|epg)$/.exec(pathname);
  if (!m) return null;
  const p = Object.fromEntries(searchParams);
  if (m[1] === 'channels') return { channels: TV_CHANNELS, total: TV_CHANNELS.length };
  if (m[1] === 'facets') return { countries: [{ id: 'FR', name: 'France', count: 8 }], languages: [], categories: [], sources: [] };
  return tvEpg(p);
}

const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': 'GET,POST,HEAD' };

export async function installNetwork(context, { base, clip, breakCss = null, serverLt = false, extra = null }) {
  const blocked = new Set();
  const clipBytes = clip ? readFileSync(clip) : null;
  await context.route('**/*', (route) => {
    const req = route.request();
    const url = new URL(req.url());
    if (url.protocol === 'data:' || url.protocol === 'blob:') return route.continue();
    if (url.origin === base && breakCss && breakCss.test(url.pathname)) return route.fulfill({ status: 200, contentType: 'text/css', body: '' });
    if (extra && extra(route, url)) return undefined;
    if (url.origin === base && !(serverLt && /\/lt\/|^\/flags$|^\/demo\//.test(url.pathname))) return route.continue();
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
    if (url.hostname === FONT_CSS_HOST) return route.fulfill({ status: 200, contentType: 'text/css', headers: CORS, body: FONT_CSS });
    if (url.hostname === FONT_FILE_HOST) {
      const file = join(FONTS, url.pathname.slice(1));
      return existsSync(file) ? route.fulfill({ status: 200, contentType: 'font/woff2', headers: CORS, body: readFileSync(file) }) : route.abort();
    }
    if (url.hostname === 'image.tmdb.org') return route.fulfill({ status: 200, contentType: 'image/webp', headers: CORS, body: posterBuffer(url.pathname) });
    const json = (status, body) => route.fulfill({ status, contentType: 'application/json', headers: CORS, body: JSON.stringify(body) });
    if (/\/config\/encode$/.test(url.pathname)) return json(200, { config: 'demo' });
    if (/^\/flags$/.test(url.pathname)) return json(200, { beta: true, tarifs: false, inscriptionLibre: false, chaines: true, posthog: null });
    if (/^\/demo\/media\/.+\.mp4$/.test(url.pathname)) {
      return clipBytes ? route.fulfill({ status: 200, contentType: 'video/webm', headers: CORS, body: clipBytes }) : route.fulfill({ status: 404, headers: CORS });
    }
    if (/^\/demo\/media\/.+\.srt$/.test(url.pathname)) {
      return route.fulfill({ status: 200, contentType: 'text/plain', headers: CORS, body: '1\n00:00:00,000 --> 00:00:20,000\nSous-titre de test\n' });
    }
    const film = /\/lt\/tmdb\/movie\/(133701|891761)$/.exec(url.pathname);
    if (film) return json(200, demoFilmDetail(film[1]));
    const tv = tvResponse(url.pathname, url.searchParams);
    if (tv) return json(200, tv);
    const mock = catalogResponse(url.pathname, url.searchParams);
    if (mock) return json(mock.status, withoutTrailers(mock.body));
    if (/\/lt\//.test(url.pathname)) return json(404, { error: 'not_found' });
    blocked.add(url.host);
    return route.abort('blockedbyclient');
  });
  return blocked;
}
