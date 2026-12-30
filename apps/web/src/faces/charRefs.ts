import { t as tr } from '../i18n';
import type { CharImage, CharRef } from './characters';
import type { CastPerson } from './match';

export interface TitleInfo {
  key: string;
  english: string;
  original: string;
  companies: string[];
  animated: boolean;
  anime: boolean;
}

export interface RefsDeps {
  fetchJson(url: string, init?: RequestInit): Promise<unknown>;
  stillsOf?(person: CastPerson): Promise<string[]>;
  storage?: Pick<Storage, 'getItem' | 'setItem'> | null;
  now?(): number;
}

const MAX_ANIMATED = 16;
const MAX_LIVE = 12;
const MAX_WIKI_IMAGES = 6;
const MAX_STILLS = 3;
const CACHE_KEY = 'laststream.who.charRefs';
const CACHE_DAYS = 30;
const CACHE_TITLES = 12;

export function characterNames(role: string): string[] {
  const clean = role.replace(/\s*[([](?:voice|voix|voz|voce|stimme|uncredited|non crédité|archive footage)[^)\]]*[)\]]/gi, '').trim();
  return clean.split(/\s+\/\s+|\s*;\s*/).map((s) => s.trim()).filter((s) => s.length > 1 && !/^(himself|herself|self|narrator|narrateur|additional voices?)$/i.test(s));
}

const fold = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
function tokens(s: string): string[] {
  return fold(s).split(/[^a-z0-9]+/).filter((w) => w.length >= 3 && !['the', 'and', 'der', 'les', 'des'].includes(w));
}

export function sameName(a: string, b: string): boolean {
  const ta = tokens(a), tb = tokens(b);
  if (!ta.length || !tb.length) return fold(a).trim() === fold(b).trim() && !!a.trim();
  const [short, long] = ta.length <= tb.length ? [ta, tb] : [tb, ta];
  return short.every((w) => long.includes(w));
}

const lastCall = new Map<string, number>();
const gates = new Map<string, Promise<unknown>>();

function gated<T>(host: string, gapMs: number, job: () => Promise<T>): Promise<T> {
  const prev = gates.get(host) || Promise.resolve();
  const run = prev.then(async () => {
    const wait = (lastCall.get(host) || 0) + gapMs - Date.now();
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    try { return await job(); } finally { lastCall.set(host, Date.now()); }
  });
  gates.set(host, run.catch(() => undefined));
  return run;
}

const STUDIO_WIKIS: [RegExp, string][] = [
  [/marvel/i, 'marvel'], [/pixar/i, 'pixar'], [/dreamworks/i, 'dreamworks'], [/ghibli/i, 'ghibli'], [/lucasfilm/i, 'starwars'],
  [/\bdc\b|dc comics|dc entertainment|dc studios/i, 'dc'], [/disney/i, 'disney'], [/nickelodeon/i, 'nickelodeon'],
  [/cartoon network/i, 'cartoonnetwork'], [/sony pictures animation/i, 'sonypicturesanimation'],
];

export function wikiCandidates(info: TitleInfo): string[] {
  const words = tokens(info.english).filter((w) => !['part', 'movie', 'film', 'season', 'chapter'].includes(w));
  const out: string[] = [];
  const add = (w: string) => { if (w && /^[a-z0-9-]{2,40}$/.test(w) && !out.includes(w)) out.push(w); };
  for (const [re, wiki] of STUDIO_WIKIS) if (info.companies.some((c) => re.test(c))) add(wiki);
  const studio = ['marvel', 'starwars', 'dc'].includes(out[0] ?? '');
  const fromTitle = [words[0] ?? '', words.slice(0, 2).join(''), words.join('')];
  if (studio) fromTitle.forEach(add);
  else { const s = out.splice(0); fromTitle.forEach(add); s.forEach(add); }
  return out.slice(0, 5);
}

const api = (wiki: string, params: Record<string, string>) =>
  `https://${wiki}.fandom.com/api.php?` + new URLSearchParams({ format: 'json', origin: '*', ...params }).toString();

interface SearchHit { title: string }
async function wikiSearch(deps: RefsDeps, wiki: string, q: string): Promise<string[]> {
  const d = await gated('fandom', 300, () => deps.fetchJson(api(wiki, { action: 'query', list: 'search', srsearch: q, srnamespace: '0', srlimit: '8' }))) as { query?: { search?: SearchHit[] } };
  return (d && d.query && d.query.search ? d.query.search : []).map((x) => String(x.title));
}

export function pickPage(results: string[], name: string, title: string): string | null {
  const want = tokens(name);
  const titleTokens = tokens(title).join(' ');
  for (const raw of results) {
    const page = raw.replace(/\/Gallery$/i, '');
    if (/\bVol\b|\/|^Category:/i.test(page)) continue;
    if (titleTokens && tokens(page).join(' ') === titleTokens) continue;
    const pt = tokens(page);
    if (want.some((w) => pt.includes(w))) return page;
  }
  return null;
}

async function findWiki(deps: RefsDeps, info: TitleInfo, first: string): Promise<string | null> {
  for (const wiki of wikiCandidates(info)) {
    const hits = await wikiSearch(deps, wiki, first + ' ' + info.english).catch(() => [] as string[]);
    if (pickPage(hits, first, info.english)) return wiki;
  }
  return null;
}

const SKIP_FILE = /logo|icon|symbol|signature|flag|\bmap\b|title card|poster|cover|vol[ _]\d|\.svg$|\.gif$/i;

export function pickFiles(files: string[], main: string | null, name: string, page: string, title: string): string[] {
  const want = [...new Set([...tokens(name), ...tokens(page).slice(0, 1)])];
  const titleWords = tokens(title);
  const ok = (f: string) => /\.(jpe?g|png|webp)$/i.test(f) && !SKIP_FILE.test(f) && want.some((w) => tokens(f).includes(w));
  const named = [...new Set(files)].filter(ok);
  const score = (f: string) => titleWords.filter((w) => tokens(f).includes(w)).length;
  named.sort((a, b) => score(b) - score(a));
  const out = main ? [main, ...named.filter((f) => f !== main)] : named;
  return out.slice(0, MAX_WIKI_IMAGES);
}

interface PagesReply { query?: { pages?: Record<string, { title?: string; pageimage?: string; images?: { title: string }[]; imageinfo?: { thumburl?: string; url?: string }[] }> } }

async function wikiImages(deps: RefsDeps, wiki: string, name: string, info: TitleInfo): Promise<string[]> {
  let page = pickPage(await wikiSearch(deps, wiki, name + ' ' + info.english), name, info.english);
  if (!page) page = pickPage(await wikiSearch(deps, wiki, name), name, info.english);
  if (!page) return [];
  const d = await gated('fandom', 300, () => deps.fetchJson(api(wiki, { action: 'query', titles: page + '|' + page + '/Gallery', prop: 'images|pageimages', imlimit: '200', piprop: 'name' }))) as PagesReply;
  const pages = Object.values((d && d.query && d.query.pages) || {});
  const main = pages.find((p) => p.title === page && p.pageimage)?.pageimage;
  const files = pages.flatMap((p) => (p.images || []).map((i) => i.title.replace(/^[^:]+:/, '')));
  const chosen = pickFiles(files, main ? main.replace(/_/g, ' ') : null, name, page, info.english);
  if (!chosen.length) return [];
  const r = await gated('fandom', 300, () => deps.fetchJson(api(wiki, { action: 'query', titles: chosen.map((f) => 'File:' + f).join('|'), prop: 'imageinfo', iiprop: 'url', iiurlwidth: '512' }))) as PagesReply;
  return Object.values((r && r.query && r.query.pages) || {})
    .map((p) => (p.imageinfo && p.imageinfo[0] ? p.imageinfo[0].thumburl || p.imageinfo[0].url || '' : ''))
    .filter((u) => u.startsWith('https://static.wikia.nocookie.net/'));
}

const ANILIST_QUERY = 'query($s:String){Media(search:$s,type:ANIME){characters(sort:[ROLE,RELEVANCE,ID],perPage:40){nodes{name{full native alternative}image{large}}}}}';

interface AniNode { name?: { full?: string; native?: string; alternative?: string[] }; image?: { large?: string } }

async function anilistCharacters(deps: RefsDeps, info: TitleInfo): Promise<AniNode[]> {
  for (const s of [info.english, info.original].filter(Boolean)) {
    const d = await gated('anilist', 2500, () => deps.fetchJson('https://graphql.anilist.co', {
      method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ query: ANILIST_QUERY, variables: { s } }),
    })).catch(() => null) as { data?: { Media?: { characters?: { nodes?: AniNode[] } } } } | null;
    const nodes = d && d.data && d.data.Media && d.data.Media.characters ? d.data.Media.characters.nodes || [] : [];
    if (nodes.length) return nodes;
  }
  return [];
}

export function anilistImage(nodes: AniNode[], names: string[]): string | null {
  for (const n of nodes) {
    const all = [n.name?.full, n.name?.native, ...(n.name?.alternative || [])].filter((x): x is string => !!x);
    if (names.some((want) => all.some((have) => sameName(want, have)))) {
      const url = n.image && n.image.large;
      if (url && url.startsWith('https://s4.anilist.co/') && !url.endsWith('default.jpg')) return url;
    }
  }
  return null;
}

type Cached = Record<string, { at: number; images: Record<string, string[]> }>;

function readCache(deps: RefsDeps): Cached {
  try { return JSON.parse((deps.storage && deps.storage.getItem(CACHE_KEY)) || '{}') as Cached; } catch (_) { return {}; }
}

function writeCache(deps: RefsDeps, key: string, images: Record<string, string[]>): void {
  if (!deps.storage) return;
  const all = readCache(deps);
  all[key] = { at: (deps.now || Date.now)(), images };
  const keep = Object.entries(all).sort((a, b) => b[1].at - a[1].at).slice(0, CACHE_TITLES);
  try { deps.storage.setItem(CACHE_KEY, JSON.stringify(Object.fromEntries(keep))); } catch (_) {}
}

function charPerson(c: CastPerson, names: string[], animated: boolean, key: string): CastPerson {
  return {
    id: c.id,
    name: names.join(' / '),
    role: animated ? tr('Voix : {name}', { name: c.name }) : tr('Joué par {name}', { name: c.name }),
    photo: c.photo,
    charKey: key,
  };
}

export async function charRefs(cast: CastPerson[], info: TitleInfo, deps: RefsDeps, alive: () => boolean = () => true): Promise<CharRef[]> {
  const people = cast.filter((c) => c && c.id != null && characterNames(c.role || '').length).slice(0, info.animated ? MAX_ANIMATED : MAX_LIVE);
  if (!people.length) return [];
  const cached = readCache(deps)[info.key];
  const fresh = cached && (deps.now || Date.now)() - cached.at < CACHE_DAYS * 86400000;
  let found: Record<string, string[]> = fresh ? cached.images : {};
  if (!fresh) {
    found = {};
    if (info.anime) {
      const nodes = await anilistCharacters(deps, info);
      for (const c of people) {
        const url = anilistImage(nodes, characterNames(c.role));
        if (url) found[String(c.id)] = [url];
      }
    }
    const wiki = alive() ? await findWiki(deps, info, characterNames(people[0]?.role ?? '')[0] ?? '').catch(() => null) : null;
    if (wiki) {
      for (const c of people) {
        if (!alive()) return [];
        const urls: string[] = [...(found[String(c.id)] || [])];
        for (const name of characterNames(c.role)) {
          if (urls.length >= MAX_WIKI_IMAGES) break;
          urls.push(...(await wikiImages(deps, wiki, name, info).catch(() => [] as string[])));
        }
        if (urls.length) found[String(c.id)] = [...new Set(urls)].slice(0, MAX_WIKI_IMAGES);
      }
    }
    if (!alive()) return [];
    writeCache(deps, info.key, found);
  }
  const out: CharRef[] = [];
  for (const c of people) {
    const names = characterNames(c.role);
    const key = String(c.id) + ':' + names.join('/');
    const images: CharImage[] = (found[String(c.id)] || []).map((url) => ({ url, named: true }));
    if (info.animated && deps.stillsOf) {
      const stills = await deps.stillsOf(c).catch(() => [] as string[]);
      images.push(...stills.slice(0, MAX_STILLS).map((url) => ({ url, named: false })));
    }
    if (!images.length) continue;
    out.push({ key, person: charPerson(c, names, info.animated, key), images });
  }
  return out;
}
