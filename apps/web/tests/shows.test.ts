// Émissions TV : rapprochement titres/guide (unitaire), puis page, fiche, rangées d'accueil et calendrier (jsdom, fetch simulé).
import fs from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { airingsFor, dayLabel, hhmm, isShowCategory, localDate, matchKnown, primeTime, programKeys, SEED_SHOWS, showKey, showName, titleKey, titleMatches, type EpgProgram, type GuideChannel } from '../src/data/shows';
import { guideShows, type Guide, resetShowsCache, resolveSeed } from '../src/data/showsApi';
import { clearCache } from '../src/data/transport';
// lastAddon se lit une fois, à l'import de config.ts : réglé avant les imports, comme au premier chargement de l'application.
vi.hoisted(() => localStorage.setItem('laststream.lastaddon', JSON.stringify({ base: 'http://localhost:7000', config: 'CFG_sh-1' })));
import { playBest } from '../src/player/sessionLoader';
import { state } from '../src/ui/state.js';
// Lecture d'un épisode : on vérifie l'appel (sources, auto-lecture) sans lancer de vrai lecteur. Stubs complets (pas de
// importOriginal) : le vrai module tire les rangées et la fiche dans un cycle d'imports qui garde le vrai playBest.
vi.mock('../src/player/sessionLoader', () => ({
  playBest: vi.fn(async () => undefined),
  closePlayer: () => undefined,
  isPlayerOpen: () => false,
}));

// Vérification « une extension en a une copie » (data/showsAvail.ts, testée à part) : ici, toutes les émissions TMDB sont
// disponibles sauf celles de `absentShows` ; les émissions du guide sans fiche sont retirées, comme dans la vraie.
const absentShows = vi.hoisted(() => new Set<number>());
const lastAvail = vi.hoisted(() => ({ current: null as null | { onChange: () => void } }));
vi.mock('../src/data/showsAvail', () => ({
  replayAvail: () => {
    const a = {
      onChange: () => {},
      keep: async () => {},
      visible: (list: Array<{ id: number | string; epg?: boolean }>) => list.filter((s) => !s.epg && !absentShows.has(Number(s.id))),
    };
    lastAvail.current = a;
    return a;
  },
}));

const hlsLoads: string[] = [];
vi.mock('hls.js', () => {
  class FakeHls {
    static isSupported = () => true;
    static Events = { FRAG_LOADED: 'f', ERROR: 'e', MANIFEST_PARSED: 'm' };
    static ErrorTypes = { NETWORK_ERROR: 'n', MEDIA_ERROR: 'd' };
    on() { /* ignoré */ }
    loadSource(u: string) { hlsLoads.push(u); }
    attachMedia() { /* ignoré */ }
    startLoad() { /* ignoré */ }
    destroy() { /* ignoré */ }
  }
  return { default: FakeHls };
});

describe('rapprochement des titres du guide', () => {
  it('normalise accents, casse, articles et suffixes Saison / Épisode', () => {
    expect(titleKey('La France a un incroyable talent')).toBe('france a un incroyable talent');
    expect(programKeys('La France a un Incroyable Talent - Saison 17 Episode 3')).toContain('france a un incroyable talent');
    expect(programKeys('Koh-Lanta (Inédit) S12E4')).toContain('koh lanta');
    expect(programKeys('Top Chef : la finale')).toContain('top chef');
  });

  it('reconnaît une émission sous ses variantes de titre', () => {
    expect(titleMatches('LA FRANCE A UN INCROYABLE TALENT - Saison 17 Episode 3', 'La France a un incroyable talent')).toBe(true);
    expect(titleMatches('Koh-Lanta : Les armes secrètes', 'Koh-Lanta')).toBe(true);
    expect(titleMatches('Koh Lanta', 'Koh-Lanta')).toBe(true);
    expect(titleMatches('Quotidien', 'Quotidien')).toBe(true);
    expect(titleMatches('Questions pour un champion', 'Questions pour un champion')).toBe(true);
    expect(titleMatches('Incroyable talent', 'La France a un incroyable talent', ['Incroyable talent'])).toBe(true);
    expect(titleMatches('Top Cher', 'Top Chef')).toBe(false); // trop court pour la tolérance aux coquilles
    expect(titleMatches('Fort Boyard : la finale', 'Fort Boyard')).toBe(true);
    expect(titleMatches('Slam story', 'Slam')).toBe(false); // nom court : égalité stricte
    expect(titleMatches('Le Journal du soir', 'Quotidien')).toBe(false);
  });

  it('liste les diffusions en cours et à venir, du plus proche au plus lointain', () => {
    const tf1: GuideChannel = { epgId: 'fr:TF1.fr', playId: 'fr:TF1.fr', name: 'TF1', logo: '', num: 1 };
    const m6: GuideChannel = { epgId: 'fr:M6.fr', playId: 'fr:M6.fr', name: 'M6', logo: '', num: 6 };
    const by = new Map([[tf1.epgId, tf1], [m6.epgId, m6]]);
    const now = 1_800_000_000;
    const progs: EpgProgram[] = [
      { channelId: 'fr:M6.fr', start: now + 7200, stop: now + 10000, title: 'Top Chef' },
      { channelId: 'fr:TF1.fr', start: now - 600, stop: now + 1200, title: 'Top Chef - Saison 15 Episode 2' },
      { channelId: 'fr:TF1.fr', start: now - 9000, stop: now - 6000, title: 'Top Chef' }, // terminé
      { channelId: 'fr:TF1.fr', start: now + 50, stop: now + 100, title: 'Météo' },
    ];
    const out = airingsFor({ name: 'Top Chef' }, progs, (p) => by.get(p.channelId), now);
    expect(out.map((a) => a.channel.name)).toEqual(['TF1', 'M6']);
    expect(matchKnown('Top Chef - Épisode 3', [{ name: 'Koh-Lanta' }, { name: 'Top Chef' }])?.name).toBe('Top Chef');
  });

  it('ce soir : un programme par chaîne entre 20 h 45 et 22 h 45, hors météo et journaux', () => {
    const date = '2026-10-20';
    const at = (h: number, m: number) => new Date(2026, 9, 20, h, m).getTime() / 1000;
    const ch = (n: number, name: string): GuideChannel => ({ epgId: name, playId: name, name, logo: '', num: n });
    const chans = new Map([['A', ch(1, 'A')], ['B', ch(2, 'B')], ['C', ch(3, 'C')]]);
    const progs: EpgProgram[] = [
      { channelId: 'A', start: at(20, 0), stop: at(20, 50), title: 'Le 20h' },
      { channelId: 'A', start: at(20, 55), stop: at(23, 0), title: 'Film A' },
      { channelId: 'B', start: at(20, 30), stop: at(20, 45), title: 'Météo' },
      { channelId: 'B', start: at(20, 45), stop: at(22, 0), title: 'Jeu B' },
      { channelId: 'B', start: at(22, 0), stop: at(23, 30), title: 'Talk B' },
      { channelId: 'C', start: at(15, 0), stop: at(16, 0), title: 'Après-midi' },
    ];
    const out = primeTime(progs, (p) => chans.get(p.channelId), date);
    expect(out.map((a) => a.title)).toEqual(['Film A', 'Jeu B']);
    expect(hhmm(at(21, 5))).toBe('21:05');
    expect(localDate(at(21, 5))).toBe(date);
    expect(dayLabel(at(21, 5), at(9, 0))).toBe('Aujourd’hui');
    expect(dayLabel(at(21, 5) + 86400, at(9, 0))).toBe('Demain');
  });
});

// ---- Interface ----
/** Horloge figée de la suite « émissions TV (interface) » : midi local, 20 octobre 2026 (jour des diffusions de `primeAt`). */
const FROZEN_AT = new Date(2026, 9, 20, 12);
const now = Math.floor(FROZEN_AT.getTime() / 1000);
const fra = [{ code: 'fra', name: 'français' }];
const ch = (id: string, name: string) => ({
  id, name, logo: '', group: 'France', cat: 'Généraliste', source: 'freetv', fast: false, url: 'https://up.example/' + id + '.m3u8', epgId: id.replace(/^fr:/, ''), flaky: false,
  country: 'FR', languages: fra, categories: [{ id: 'generaliste', label: 'Généraliste' }], reliability: 'high', alternatives: [], sig: 'SIG_' + id.replace(/\W/g, ''),
});
const CHANNELS = [ch('fr:France3.fr', 'France 3'), ch('fr:M6.fr', 'M6'), ch('fr:TF1.fr', 'TF1')];
/** Programmes ajoutés au guide par un test (dernier test du fichier : le guide est rechargé avec `resetShowsCache`). */
type EpgRow = { channelId: string; start: number; stop: number; title: string; desc: string; icon: string; category: string };
const extraEpg: EpgRow[] = [];
/** Porte des pages « Voir plus » (null : pas de retenue). */
let moreGate: Promise<void> | null = null;
/** Réponse de recherche TMDB, identique pour toute requête (comme une recherche approximative) : seuls les noms qui correspondent sont retenus. */
const SEARCH_HITS = [
  { id: 1003, name: 'Top Chef', poster_path: '/tc.jpg', backdrop_path: '/tcb.jpg', popularity: 30, origin_country: ['FR'], overview: 'Cuisine.', genre_ids: [10764] },
  { id: 3001, name: 'Le Grand Quiz du Dimanche', poster_path: '/gq.jpg', backdrop_path: '/gqb.jpg', popularity: 5, origin_country: ['FR'], overview: 'Quiz.', genre_ids: [] },
];

function primeAt(dayOffset: number): [number, number] {
  const d = new Date();
  return [new Date(d.getFullYear(), d.getMonth(), d.getDate() + dayOffset, 20, 50).getTime() / 1000, new Date(d.getFullYear(), d.getMonth(), d.getDate() + dayOffset, 22, 50).getTime() / 1000];
}

const calls: string[] = [];
function mockFetch(url: string): Response {
  calls.push(url);
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  const u = new URL(url);
  const p = u.pathname;
  if (p.endsWith('/lt/tv/channels')) return json({ total: CHANNELS.length, page: 1, limit: 500, channels: CHANNELS });
  if (p.endsWith('/lt/tv/facets')) return json({ total: 3, countries: [{ code: 'FR', name: 'France', count: 3 }], languages: [{ code: 'fra', name: 'français', count: 3 }], categories: [], sources: [] });
  if (p.endsWith('/lt/tv/epg')) {
    const ids = String(u.searchParams.get('ids') || '').split(',').filter(Boolean);
    const out: unknown[] = [];
    ids.forEach((id) => {
      [0, 1].forEach((off) => {
        const [s, e] = primeAt(off);
        const title = id === 'fr:M6.fr' ? 'Top Chef - Saison 15 Episode 2' : 'Film du soir ' + id;
        out.push({ channelId: id, start: s, stop: e, title, desc: 'Résumé.', icon: '', category: id === 'fr:M6.fr' ? 'Divertissement' : 'Film' });
      });
      if (id === 'fr:TF1.fr') out.push({ channelId: id, start: now - 1200, stop: now + 2400, title: 'La France a un incroyable talent - Saison 17 Episode 3', desc: 'Les auditions.', icon: '', category: 'Divertissement' });
    });
    extraEpg.forEach((x) => { if (ids.includes(x.channelId)) out.push(x); });
    return json(out);
  }
  if (p.endsWith('/lt/tmdb/discover/tv')) {
    const LF = { id: 1001, name: 'La France a un incroyable talent', poster_path: '/lf.jpg', backdrop_path: '/lfb.jpg', popularity: 80, overview: 'Le télécrochet.', genre_ids: [10764] };
    const LOL = { id: 1002, name: 'LOL : qui rit, sort !', poster_path: '/lol.jpg', backdrop_path: '/lolb.jpg', popularity: 60, overview: 'Qui rit sort.', genre_ids: [35] };
    // Requête par genres (sans type) : une seule page, déjà connue.
    if (!u.searchParams.has('with_type')) return json({ page: 1, total_pages: 1, results: [LF, LOL] });
    // Source par type : sept pages (trois au premier chargement, puis deux à chaque « Voir plus »). 2003 sans affiche : exclu.
    const show = (id: number, name: string, popularity: number, genres: number[], extra: Record<string, unknown> = {}) => ({
      id, name, poster_path: '/p' + id + '.jpg', backdrop_path: null, popularity, overview: 'Émission.', genre_ids: genres, ...extra,
    });
    const typed: Record<number, unknown[]> = {
      1: [LF, LOL],
      2: [show(2002, 'Émission sans genre', 20, [])],
      3: [LOL, show(2003, 'Sans affiche', 15, [35], { poster_path: null })],
      4: [show(2001, 'Émission divertissante', 12, [35]), show(2004, 'Autre divertissement', 9, [35])],
      5: [show(2004, 'Autre divertissement', 9, [35]), show(2005, 'Téléréalité en plus', 8, [10764])],
      6: [show(2006, 'Divertissement bis', 7, [35])],
      7: [show(2007, 'Téléréalité bis', 6, [10764])],
    };
    return json({ page: Number(u.searchParams.get('page') || 1), total_pages: 7, results: typed[Number(u.searchParams.get('page') || 1)] ?? [] });
  }
  if (p.endsWith('/lt/tmdb/search/tv')) return json({ results: SEARCH_HITS });
  const watch = /\/lt\/tmdb\/tv\/(\d+)\/watch\/providers$/.exec(p);
  if (watch) return json({ results: { FR: watch[1] === '1002' ? { flatrate: [{ provider_name: 'Prime Video', logo_path: '/pv.jpg', display_priority: 1 }], link: 'https://tmdb.example/x' } : {} } });
  const season = /\/lt\/tmdb\/tv\/(\d+)\/season\/(\d+)$/.exec(p);
  if (season) return json({ episodes: [
    { episode_number: 1, name: 'Auditions 1', air_date: '2026-09-01', runtime: 0, overview: '', still_path: null },
    { episode_number: 2, name: 'Auditions 2', air_date: '2026-09-08', runtime: 52, overview: 'Deuxième.', still_path: '/s2.jpg' },
    { episode_number: 3, name: 'Futur', air_date: '2999-01-01', runtime: 50, overview: '', still_path: null },
  ] });
  const tvd = /\/lt\/tmdb\/tv\/(\d+)$/.exec(p);
  if (tvd) {
    const next = tvd[1] === '1002' ? { air_date: new Date(Date.now() + 5 * 864e5).toISOString().slice(0, 10), season_number: 3, episode_number: 1, name: 'Nouvelle saison' } : null;
    const last = tvd[1] === '1002' ? { air_date: '2026-09-08', season_number: 1, episode_number: 2, name: 'Auditions 2', runtime: 52 } : null;
    const genres = { 1001: [{ id: 10764, name: 'Téléréalité' }], 1002: [{ id: 35, name: 'Divertissement' }] }[tvd[1]!] || [];
    // Animateur en premier (rôle d'hôte) : « Présenté par » ; la seconde n'a pas de photo : initiales.
    const credits = tvd[1] === '1001' ? { cast: [
      { id: 11, name: 'Animateur Test', character: 'Himself - Host', profile_path: '/a.jpg' },
      { id: 12, name: 'Chroniqueuse Test', character: 'Himself - Jury', profile_path: null },
    ] } : { cast: [] };
    return json({ id: Number(tvd[1]), name: { 1001: 'La France a un incroyable talent', 1002: 'LOL : qui rit, sort !', 1003: 'Top Chef' }[tvd[1]!] || 'Série', overview: 'Synopsis de l’émission.', poster_path: '/p.jpg', backdrop_path: '/b.jpg',
      status: 'Returning Series', networks: [{ name: tvd[1] === '1002' ? 'Prime Video' : 'TF1' }], genres, credits, next_episode_to_air: next, last_episode_to_air: last,
      seasons: [{ season_number: 1, air_date: '2026-01-01', episode_count: 10 }] });
  }
  if (p.includes('/lt/series/')) return json({ error: 'not_found' }, 404);
  if (p.includes('/lt/tmdb/')) return json({ results: [] });
  return json({ error: 'not_found' }, 404);
}

async function settle(ms = 60): Promise<void> {
  for (let i = 0; i < 20; i += 1) await new Promise((r) => setTimeout(r, ms / 20));
}

it('ce soir : ignore les chaînes d’information et les créneaux sans données', () => {
  const at = (h: number, m: number) => new Date(2026, 9, 20, h, m).getTime() / 1000;
  const news: GuideChannel = { epgId: 'N', playId: 'N', name: 'BFM TV', logo: '', num: 15 };
  const gen: GuideChannel = { epgId: 'G', playId: 'G', name: 'NRJ 12', logo: '', num: 12 };
  const by = new Map([['N', news], ['G', gen]]);
  const progs: EpgProgram[] = [
    { channelId: 'N', start: at(21, 0), stop: at(23, 0), title: 'Grand Soir' },
    { channelId: 'G', start: at(21, 0), stop: at(23, 0), title: 'No Data' },
  ];
  expect(primeTime(progs, (p) => by.get(p.channelId), '2026-10-20')).toEqual([]);
});

describe('catégories du guide', () => {
  it('reconnaît les émissions : divertissement, jeu, magazine, documentaire, talk-show, téléréalité, variétés…', () => {
    ['Divertissement', 'DIVERTISSEMENT', 'Jeu', 'jeu', 'Magazine d’information', 'Magazine de l’art de vivre', 'Magazine de cinéma', 'News magazine',
      'Documentaire', 'Talk-show', 'Talk Show', 'Téléréalité', 'Télé-réalité', 'Reality', 'Variétés', 'Émission', 'Game Show', 'Dating Show']
      .forEach((c) => expect(isShowCategory(c), c).toBe(true));
  });

  it('écarte la fiction, l’information, la météo, le sport et les genres vides ou inconnus', () => {
    ['Film', 'Cinéma', 'Cinema', 'Téléfilm', 'Série TV', 'Série d’animation', 'Série documentaire', 'Dessin animé', 'Jeunesse', 'Journal', 'Météo',
      'Clips', 'Sport', 'Autre', 'Programme indéterminé', 'News', '', '   ', null, undefined]
      .forEach((c) => expect(isShowCategory(c), String(c)).toBe(false));
  });

  it('nom et clé d’une émission du guide : première partie du titre, sans saison ni épisode', () => {
    expect(showName('Koh-Lanta : La légende - Épisode 3')).toBe('Koh-Lanta');
    expect(showName('LOL : qui rit, sort !')).toBe('LOL');
    expect(showName('Top Chef - Saison 15 Episode 2')).toBe('Top Chef');
    expect(showKey('Koh-Lanta : La légende')).toBe('koh lanta');
    expect(showKey('La France a un incroyable talent - S17E3')).toBe('france a un incroyable talent');
  });
});

describe('émissions du guide sans fiche TMDB', () => {
  const T = 1_800_000_000;
  const tf1: GuideChannel = { epgId: 'fr:TF1.fr', playId: 'fr:TF1.fr', name: 'TF1', logo: '', num: 1 };
  const m6: GuideChannel = { epgId: 'fr:M6.fr', playId: null, name: 'M6', logo: '', num: 6 };
  const guide = (programs: EpgProgram[]): Guide => {
    const by = new Map([[tf1.epgId, tf1], [m6.epgId, m6]]);
    return { channels: [tf1, m6], programs, channelOf: (p) => by.get(p.channelId), catalog: new Map(), at: T };
  };

  it('regroupe les diffusions par émission ; écarte les connues, les terminées et les autres genres', () => {
    const out = guideShows(guide([
      { channelId: 'fr:TF1.fr', start: T + 3600, stop: T + 7200, title: 'Jeu Test : la finale - Épisode 2', desc: 'Court.', icon: '', category: 'Jeu' },
      { channelId: 'fr:M6.fr', start: T + 600, stop: T + 4000, title: 'Jeu Test - Épisode 3', desc: 'Une description plus longue.', icon: 'https://i.example/jt.png', category: 'Jeu' },
      { channelId: 'fr:TF1.fr', start: T + 9000, stop: T + 12000, title: 'Jeu Test', desc: '', icon: '', category: 'Jeu' },
      { channelId: 'fr:TF1.fr', start: T + 100, stop: T + 900, title: 'Connue', desc: '', icon: '', category: 'Divertissement' },
      { channelId: 'fr:TF1.fr', start: T - 7200, stop: T - 60, title: 'Terminée', desc: '', icon: '', category: 'Divertissement' },
      { channelId: 'fr:TF1.fr', start: T + 100, stop: T + 900, title: 'Un Film', desc: '', icon: '', category: 'Film' },
      { channelId: 'fr:TF1.fr', start: T + 100, stop: T + 900, title: 'Documentaire Nature', desc: '', icon: '', category: 'Documentaire' },
    ]), [{ name: 'Connue' }], T);
    expect(out.map((s) => s.name).sort()).toEqual(['Documentaire Nature', 'Jeu Test']);
    const jt = out.find((s) => s.name === 'Jeu Test')!;
    expect(jt).toMatchObject({
      id: 'epg:jeu-test', epg: true, poster: '', backdrop: '', popularity: 0, genres: [], platform: '', next: null,
      category: 'Jeu', icon: 'https://i.example/jt.png', overview: 'Une description plus longue.',
    });
    expect(jt.airings.map((a) => a.start)).toEqual([T + 600, T + 3600, T + 9000]); // triées par début
    expect(jt.airings[0]!.channel.name).toBe('M6');
    expect(out.find((s) => s.name === 'Documentaire Nature')!.id).toBe('epg:documentaire-nature');
  });

  it('titre générique avant « : » (Documentaire…) : le titre complet nomme l’émission', () => {
    expect(showName('Documentaire : Le Mont Blanc')).toBe('Documentaire : Le Mont Blanc');
    expect(showKey('Documentaire : Les volcans')).toBe('documentaire les volcans');
    const out = guideShows(guide([
      { channelId: 'fr:TF1.fr', start: T + 100, stop: T + 900, title: 'Documentaire : Le Mont Blanc', desc: '', icon: '', category: 'Documentaire' },
      { channelId: 'fr:TF1.fr', start: T + 1000, stop: T + 1800, title: 'Documentaire : Les volcans', desc: '', icon: '', category: 'Documentaire' },
    ]), [], T);
    expect(out.map((s) => s.name).sort()).toEqual(['Documentaire : Le Mont Blanc', 'Documentaire : Les volcans']);
    expect(out.map((s) => s.id).sort()).toEqual(['epg:documentaire-le-mont-blanc', 'epg:documentaire-les-volcans']);
  });

  it('une émission déjà connue sous un alias n’est pas reprise', () => {
    const out = guideShows(guide([{ channelId: 'fr:TF1.fr', start: T + 100, stop: T + 900, title: 'Jeu Test', desc: '', icon: '', category: 'Jeu' }]), [{ name: 'Autre', aliases: ['Jeu Test'] }], T);
    expect(out).toEqual([]);
  });
});

describe('émissions TV (interface)', () => {
  beforeAll(async () => {
    // Seule Date est figée (settle() attend par setTimeout) : sans cela, le direct de TF1 (now - 20 min) tombe la veille
    // entre 00 h et 00 h 20 et n'apparaît pas au calendrier du jour.
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(FROZEN_AT);
    const html = fs.readFileSync(path.resolve(__dirname, '../index.html'), 'utf8');
    document.body.innerHTML = html.slice(html.indexOf('<body>') + 6, html.indexOf('</body>')).replace(/<script[\s\S]*?<\/script>/g, '');
    localStorage.setItem('laststream.lastaddon', JSON.stringify({ base: 'http://localhost:7000', config: 'CFG_sh-1' }));
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      // « Voir plus » (pages 4 et suivantes) : la requête est notée, la réponse retenue tant que le test tient la porte.
      const res = mockFetch(String(url));
      if (moreGate && /with_type=1%7C3%7C5%7C0/.test(String(url)) && Number(new URL(String(url)).searchParams.get('page')) >= 4) await moreGate;
      return res;
    }));
    window.scrollTo = () => undefined;
    Element.prototype.scrollIntoView = () => undefined;
    await import('../src/main');
    await settle(1800);
  });
  afterAll(() => { vi.useRealTimers(); });

  it('requêtes de découverte : source par type (pays, popularité, pages 1 à 3) et requête par genres', () => {
    const disc = calls.filter((c) => c.includes('/lt/tmdb/discover/tv')).map((c) => new URL(c).searchParams);
    const typed = disc.filter((q) => q.get('with_type') === '1|3|5|0'); // les autres rangées de l'accueil n'ont pas ce type
    expect(typed.map((q) => q.get('page'))).toEqual(['1', '2', '3']);
    typed.forEach((q) => {
      expect(q.get('with_type')).toBe('1|3|5|0'); // actualités, téléréalité, talk-shows, documentaires
      expect(q.get('with_origin_country')).toBe('FR');
      expect(q.get('sort_by')).toBe('popularity.desc');
      expect(q.has('vote_count.gte')).toBe(false); // plus de seuil de votes
      expect(q.has('with_original_language')).toBe(false);
    });
    const byGenre = disc.filter((q) => q.get('with_genres') === '10764|10767|10763');
    expect(byGenre.map((q) => q.get('page'))).toEqual(['1']);
    expect(byGenre[0]!.get('with_origin_country')).toBe('FR');
  });

  it('accueil : entrée de menu TV, « Ce soir à la TV » et « Émissions du moment »', () => {
    const app = document.getElementById('app')!;
    expect(app.querySelector('.nav a[href="#/tele"]')).not.toBeNull(); // les émissions sont dans l'espace TV
    const rowCards = Array.from(app.querySelectorAll('#emissions .show-card'));
    const byId = (id: string) => rowCards.find((c) => c.getAttribute('data-showopen') === id)!;
    expect(byId('1001').querySelector('.card-meta')!.textContent).toBe('En direct · TF1');
    expect(byId('1001').querySelector('.show-live')).not.toBeNull();
    expect(byId('1002').querySelector('.card-meta')!.textContent).toMatch(/^Prime Video · épisode le /);
    const tonight = Array.from(app.querySelectorAll('#ce-soir .show-card'));
    expect(tonight.length).toBeGreaterThanOrEqual(3);
    // Top Chef (M6) retrouvé sur TMDB : fond paysage (backdrop) et lien vers l'émission ; les autres restent liés à la chaîne.
    const topChef = tonight.find((c) => c.getAttribute('data-showopen') === '1003')!;
    expect(topChef).toBeTruthy();
    expect(topChef.querySelector('img')!.getAttribute('src')).toContain('/tcb.jpg');
    expect(tonight.find((c) => c.getAttribute('data-showwatch') === 'fr:TF1.fr')).toBeTruthy();
    const nums = Array.from(app.querySelectorAll('#ce-soir .ch-num')).map((n) => Number(n.textContent));
    // Ordre officiel des chaînes ; France 2 (2), absente du catalogue de test, n'a aucun flux lisible : pas au guide.
    expect(nums.slice(0, 3)).toEqual([1, 3, 6]);
    expect(nums).not.toContain(2);
    // Les émissions suivies d'office sont cherchées sur TMDB même sans diffusion au guide (« Quotidien » n'est pas au guide).
    const searched = calls.filter((c) => c.includes('/lt/tmdb/search/tv')).map((c) => new URL(c).searchParams.get('query'));
    expect(searched).toContain('Quotidien');
    expect(searched.length).toBeLessThanOrEqual(SEED_SHOWS.length); // une recherche par titre suivi, sauf ceux déjà connus
  });

  it('recherche d’une émission suivie : sans nom correspondant, aucune fiche (le premier résultat n’est pas pris au hasard)', async () => {
    expect(await resolveSeed({ name: 'Quotidien' })).toBeNull();
    expect(await resolveSeed({ name: 'Top Chef' })).toMatchObject({ id: 1003 });
  });

  it('cache des recherches : une entrée de l’ancienne clé est ignorée et la recherche reprend', async () => {
    const stale = { at: Date.now(), show: { id: 9999, name: 'Repli du premier résultat', poster: '/x.jpg', backdrop: '', overview: '', popularity: 1, firstAir: '', genres: [] } };
    localStorage.setItem('laststream.shows.seeds', JSON.stringify({ 'Le Grand Quiz du Dimanche': stale }));
    expect(await resolveSeed({ name: 'Le Grand Quiz du Dimanche' })).toMatchObject({ id: 3001 });
    const v2 = JSON.parse(localStorage.getItem('laststream.shows.seeds.v2') || '{}');
    expect(v2['Le Grand Quiz du Dimanche']).toMatchObject({ show: { id: 3001 } });
  });

  it('page Émissions TV : à la télé / autres émissions', async () => {
    location.hash = '#/emissions';
    await settle(500);
    const page = document.querySelector('#detail .shows-page')!;
    expect(page).not.toBeNull();
    const ids = Array.from(page.querySelectorAll('.show-card')).map((c) => c.getAttribute('data-showopen'));
    expect(ids).toEqual(expect.arrayContaining(['1001', '1002', '1003']));
    const grids = page.querySelectorAll('.lib-grid');
    expect(Array.from(grids[0]!.querySelectorAll('.show-card')).map((c) => c.getAttribute('data-showopen'))).toEqual(expect.arrayContaining(['1001', '1003']));
    expect(grids[1]!.querySelector('[data-showopen="1002"]')).not.toBeNull();
    // Héros : une des émissions connues avec fond (selon l'heure, la soirée ou la plus populaire) ; son titre reçoit le focus.
    const hero = page.querySelector('.sv-hero')!;
    expect(hero.querySelector('.sv-kicker')).not.toBeNull();
    expect(['La France a un incroyable talent', 'Top Chef']).toContain(hero.querySelector('#svc-title')!.textContent);
    expect(hero.querySelector('[data-showopen]')).not.toBeNull();
    expect(page.querySelector('.sv-top [data-showopen="1001"]')).not.toBeNull(); // Top 10 : sections 3 à 5 présentes
    // Section « Toutes les émissions » (sans diffusion annoncée) : titre, compte discret, bouton « Voir plus » (TMDB a des pages suivantes).
    expect(page.querySelector('#sv-h-stream')!.textContent).toContain('Toutes les émissions');
    expect(page.querySelector('#sv-stream-count')!.textContent).toBe('2 émissions');
    expect(Array.from(page.querySelectorAll('#sv-stream-grid .show-card')).map((c) => c.getAttribute('data-showopen')).sort()).toEqual(['1002', '2002']);
    expect(page.querySelector('#sv-more')!.textContent).toBe('Voir plus d’émissions');
    // Replay et émissions : le clic ouvre la fiche de l'émission (#/tv/{id}), où ses épisodes se lancent.
    (page.querySelector('[data-showopen="1001"]') as HTMLElement).click();
    await settle(100);
    expect(location.hash).toBe('#/tv/1001');
    location.hash = '#/emission/1001'; // test suivant : fiche « émission » (diffusions), ouverte depuis l'accueil ou le calendrier
  });

  it('page Replay et émissions : une émission qu’aucune extension ne propose n’est pas affichée', async () => {
    location.hash = '#/emissions';
    await settle(500);
    const page = document.querySelector('#detail .shows-page')!;
    expect(page.querySelector('[data-showopen="2002"]')).not.toBeNull();
    // Trouvée absente après l'affichage : la zone est redessinée sans elle, le focus reste sur la carte tenue.
    (page.querySelector('#sv-stream-grid [data-showopen="1002"]') as HTMLElement).focus();
    absentShows.add(2002);
    lastAvail.current!.onChange();
    expect(page.querySelector('[data-showopen="2002"]')).toBeNull();
    expect(page.querySelector('#sv-stream-count')!.textContent).toBe('1 émission');
    expect((document.activeElement as HTMLElement).dataset.showopen).toBe('1002');
    // Aucune émission disponible : un seul message, pas de sections vides.
    [1001, 1002, 1003, 2001, 2002, 3001].forEach((id) => absentShows.add(id));
    lastAvail.current!.onChange();
    expect(page.querySelector('#sv-zone')!.textContent).toBe('Aucune émission n’est proposée par tes extensions pour le moment.');
    absentShows.clear();
    location.hash = '#/emission/1001';
  });


  it('fiche d’une émission : prochaines diffusions, direct, épisodes précédents, suivre, lecture', async () => {
    await settle(700);
    const d = document.querySelector('#detail .show-fiche')!;
    expect(d).not.toBeNull();
    expect(d.querySelector('#f-title')!.textContent).toBe('La France a un incroyable talent');
    expect(d.querySelector('.sf-kicker')!.textContent).toBe('Émission TV · Téléréalité');
    const meta = d.querySelector('.sf-hero .sf-meta')!.textContent!;
    expect(meta).toContain('TF1');
    expect(meta).toContain('En cours');
    expect(meta).toContain('Présenté par Animateur Test');
    const air = d.querySelector('.sf-airs-list .sf-air.is-live')!;
    expect(air.textContent).toContain('TF1');
    expect(air.textContent).toContain('En direct');
    expect(air.querySelector('.progress')).not.toBeNull();
    expect(d.querySelector('.sf-past .sf-ep')!.textContent).toContain('Auditions 2'); // le plus récent d'abord
    expect(d.querySelector('#show-past')!.textContent).not.toContain('Futur');
    expect(d.querySelector('[data-follow="tv:1001"]')).not.toBeNull();
    // Bouton principal de la fiche en direct : « Regarder en direct » (data-showwatch), pas de « Revoir ».
    const main = d.querySelector('.sf-hero [data-showwatch]') as HTMLElement;
    expect(main.textContent).toContain('Regarder en direct');
    expect(main.dataset.showwatch).toBe('fr:TF1.fr');
    expect(d.querySelector('.sf-hero [data-showep]')).toBeNull();
    (air.querySelector('[data-showwatch]') as HTMLElement).click();
    await settle(400);
    const player = document.getElementById('player') as HTMLElement;
    expect(player.hidden).toBe(false);
    expect(hlsLoads).toContain('http://localhost:7000/CFG_sh-1/lt/tv/hls?u=' + encodeURIComponent('https://up.example/fr:TF1.fr.m3u8') + '&s=SIG_frTF1fr');
    (player.querySelector('[data-pclose]') as HTMLElement).click();
    expect(player.hidden).toBe(true);
  });

  it('fiche d’une émission de streaming : plateforme et nouvel épisode', async () => {
    location.hash = '#/emission/1002';
    await settle(700);
    const d = document.querySelector('#detail .show-fiche')!;
    const next = d.querySelector('#show-next') as HTMLElement;
    expect(next.hidden).toBe(false);
    expect(next.textContent).toContain('Nouvel épisode');
    expect(next.textContent).toContain('Streaming sur Prime Video');
    expect(d.querySelector('#show-where')!.textContent).toContain('Disponible sur');
    expect(d.querySelector('.sf-air')).toBeNull();
    expect(d.querySelector('.sf-airs .row-msg')!.textContent).toContain('Aucune diffusion annoncée');
    // Pas de direct : le bouton principal reprend le dernier épisode diffusé (sources de cet épisode).
    expect(d.querySelector('.sf-hero [data-showwatch]')).toBeNull();
    expect(d.querySelector('.sf-hero [data-showep="1:2"]')!.textContent).toContain('Revoir le dernier épisode');
    expect(d.querySelector('.sf-hero [data-follow="tv:1002"]')).not.toBeNull();
  });

  it('épisode passé : la vignette et « Revoir » lancent playBest pour cet épisode', async () => {
    const d = document.querySelector('#detail .show-fiche')!;
    const card = d.querySelector('#show-past [data-showep="1:2"]') as HTMLElement;
    expect(card.tagName).toBe('BUTTON');
    expect(card.textContent).toContain('S1 · É2');
    expect(card.textContent).toContain('52 min'); // durée du 2e épisode
    expect(card.querySelector('img')!.getAttribute('src')).toContain('/s2.jpg');
    card.click();
    await settle(20);
    expect(playBest).toHaveBeenCalledTimes(1);
    const [req, opener] = vi.mocked(playBest).mock.calls[0]!;
    expect(req).toMatchObject({ type: 'tv', id: '1002', season: 1, episode: 2, key: 'tv:1002', name: 'LOL : qui rit, sort !' });
    expect(opener).toBe(card);
    expect(location.hash).toBe('#/emission/1002'); // la fiche reste ouverte
    // Un survol réécrit state.ficheName : le nom transmis doit venir de la fiche (data-name), pas de ce champ global.
    Object.assign(state, { ficheName: 'Nom écrasé par un survol' });
    (d.querySelector('.sf-hero [data-showep="1:2"]') as HTMLElement).click();
    await settle(20);
    expect(playBest).toHaveBeenCalledTimes(2);
    expect(vi.mocked(playBest).mock.calls[1]![0]).toMatchObject({ type: 'tv', id: '1002', season: 1, episode: 2, name: 'LOL : qui rit, sort !' });
  });

  it('présentation : avatars (photo ou initiales) et présentateur de la fiche', async () => {
    location.hash = '#/emission/1002';
    await settle(700);
    expect(document.querySelector('#detail .show-fiche #sf-h-cast')).toBeNull(); // aucun casting pour cette émission
    location.hash = '#/emission/1001';
    await settle(700);
    const page = document.querySelector('#detail .show-fiche')!;
    const people = Array.from(page.querySelectorAll('.sf-cast .sf-person'));
    expect(page.querySelector('#sf-h-cast')!.textContent).toBe('Présentation');
    expect(people.map((p) => p.querySelector('.sf-pn')!.textContent)).toEqual(['Animateur Test', 'Chroniqueuse Test']);
    expect(people[0]!.querySelector('.sf-pr')!.textContent).toBe('Himself - Host');
    expect(people[0]!.querySelector('.sf-av img')!.getAttribute('src')).toContain('/a.jpg');
    expect(people[1]!.querySelector('.sf-av')!.textContent).toBe('CT');
    expect(page.querySelector('.sf-hero .sf-meta')!.textContent).toContain('Présenté par Animateur Test');
  });

  it('carte « Prochaine diffusion » : heure de fin et chaîne en direct, barre de progression', () => {
    const d = document.querySelector('#detail .show-fiche')!;
    const card = d.querySelector('#show-next') as HTMLElement;
    expect(card.hidden).toBe(false);
    expect(card.textContent).toContain('Prochaine diffusion');
    expect(card.textContent).toContain('TF1 · canal');
    expect(card.textContent).toContain('En direct jusqu’à ' + hhmm(now + 2400));
    expect(card.querySelector('.sf-bar > span')).not.toBeNull();
    expect(card.textContent).not.toContain('Streaming sur'); // TMDB ne donne aucun fournisseur pour cette émission
  });

  it('calendrier : diffusions TV des émissions suivies avec puce « TV »', async () => {
    localStorage.setItem('laststream.follows', JSON.stringify([{ type: 'tv', id: 1001, title: 'La France a un incroyable talent', poster: '/lf.jpg', addedAt: 1 }]));
    location.hash = '#/';
    await settle(100);
    location.hash = '#/calendar';
    await settle(700);
    const chip = document.querySelector('#detail [data-calkind="airing"]') as HTMLElement;
    expect(chip.textContent).toBe('TV');
    const ev = document.querySelector('#detail .cal-ev.kind-airing [data-showopen]') as HTMLElement;
    expect(ev).not.toBeNull();
    expect(ev.title).toMatch(/^\d{2}:\d{2} · TF1 · La France a un incroyable talent$/);
    expect(ev.getAttribute('data-showopen')).toBe('1001');
    chip.click();
    await settle(100);
    expect(document.querySelector('#detail .cal-ev.kind-airing')).toBeNull();
  });

  it('page Émissions TV : onglets de genre filtrent les sections, sans appel réseau', async () => {
    location.hash = '#/emissions';
    await settle(500);
    const tabs = Array.from(document.querySelectorAll<HTMLElement>('#detail .sv-tab'));
    expect(tabs.map((t) => t.textContent)).toEqual(['Tout', 'Téléréalité', 'Divertissement']);
    expect(tabs[0]!.getAttribute('aria-pressed')).toBe('true');
    const zoneIds = () => Array.from(document.querySelectorAll('#detail #sv-zone [data-showopen]')).map((c) => c.getAttribute('data-showopen'));
    expect(zoneIds()).toEqual(expect.arrayContaining(['1001', '1002', '1003']));
    const before = calls.length;
    tabs[1]!.click(); // Téléréalité : LOL (divertissement) disparaît des sections, les deux autres restent
    await settle(50);
    expect(tabs[1]!.getAttribute('aria-pressed')).toBe('true');
    expect(tabs[0]!.getAttribute('aria-pressed')).toBe('false');
    expect(zoneIds()).toEqual(expect.arrayContaining(['1001', '1003']));
    expect(zoneIds()).not.toContain('1002');
    expect(calls.length).toBe(before);
    tabs[2]!.click(); // Divertissement : seulement LOL
    await settle(50);
    expect(zoneIds().length).toBeGreaterThan(0);
    expect(zoneIds().every((id) => id === '1002')).toBe(true);
    tabs[0]!.click();
    await settle(50);
    expect(zoneIds()).toEqual(expect.arrayContaining(['1001', '1002', '1003']));
    expect(document.querySelector('#detail .sv-hero #svc-title')).not.toBeNull(); // le héros ne change pas avec le filtre
  });

  it('page Émissions TV : « Voir plus » ajoute les pages suivantes sans doublon, en suivant le genre actif', async () => {
    location.hash = '#/';
    await settle(100);
    location.hash = '#/emissions';
    await settle(500);
    const page = document.querySelector('#detail .shows-page')!;
    const ids = () => Array.from(page.querySelectorAll('#sv-stream-grid .show-card')).map((c) => c.getAttribute('data-showopen'));
    const count = () => page.querySelector('#sv-stream-count')!.textContent;
    const tab = (label: string) => Array.from(document.querySelectorAll<HTMLElement>('#detail .sv-tab')).find((t) => t.textContent === label)!;
    const typedPages = () => calls.filter((c) => c.includes('with_type=1%7C3%7C5%7C0')).map((c) => new URL(c).searchParams.get('page'));
    const first = typedPages().length;
    expect(page.querySelector('#sv-more')).not.toBeNull();
    (page.querySelector('#sv-more') as HTMLElement).click();
    await settle(200);
    expect(typedPages().slice(first)).toEqual(['4', '5']); // deux pages suivantes, sans nouveau premier chargement
    expect(ids()).toHaveLength(5); // 2004 figure sur les pages 4 et 5 : une seule carte
    expect(ids()).toEqual(expect.arrayContaining(['1002', '2002', '2001', '2004', '2005']));
    expect(count()).toBe('5 émissions');
    expect(page.querySelector('#sv-more')).not.toBeNull(); // pages 6 et 7 restent à charger
    // Téléréalité : seule l'émission de ce genre reste ; « Voir plus » ajoute la page 7 (2007), pas la 6 (divertissement).
    tab('Téléréalité').click();
    await settle(50);
    expect(ids()).toEqual(['2005']);
    expect(count()).toBe('1 émission');
    (page.querySelector('#sv-more') as HTMLElement).click();
    await settle(200);
    expect(ids()).toEqual(expect.arrayContaining(['2005', '2007']));
    expect(ids()).not.toContain('2006');
    expect(count()).toBe('2 émissions');
    expect(page.querySelector('#sv-more')).toBeNull(); // plus de page chez TMDB : bouton masqué
    expect(page.querySelector('.shows-more')).toBeNull();
    tab('Tout').click();
    await settle(50);
    expect(ids()).toHaveLength(7); // la liste complète reflète toutes les pages chargées
    expect(count()).toBe('7 émissions');
    expect(typedPages().slice(first)).toEqual(['4', '5', '6', '7']);
  });

  it('émissions du guide sans fiche TMDB : absentes de la page, fiche « epg: » ; une fiche TMDB si le nom correspond', async () => {
    extraEpg.push(
      { channelId: 'fr:M6.fr', start: now + 2 * 3600, stop: now + 3 * 3600, title: 'Les Enquêtes du soir - Épisode 4', desc: 'Une <i>enquête</i>.', icon: 'https://img.example/enq.jpg', category: 'Magazine d’information' },
      { channelId: 'fr:TF1.fr', start: now + 30 * 3600, stop: now + 31 * 3600, title: 'Les Enquêtes du soir - Épisode 5', desc: '', icon: '', category: 'Magazine d’information' },
      { channelId: 'fr:TF1.fr', start: now + 3600, stop: now + 2 * 3600, title: 'Le Grand Quiz du Dimanche', desc: 'Des questions.', icon: '', category: 'Jeu' },
      { channelId: 'fr:TF1.fr', start: now + 4 * 3600, stop: now + 5 * 3600, title: 'Un Film Quelconque', desc: '', icon: '', category: 'Film' },
      { channelId: 'fr:M6.fr', start: now - 2 * 3600, stop: now - 3600, title: 'Émission terminée', desc: '', icon: '', category: 'Divertissement' },
    );
    clearCache(); // le guide est en cache client par URL, expiré selon Date : l'horloge figée ne l'expire pas, il faut repartir sur le réseau
    resetShowsCache();
    location.hash = '#/';
    await settle(100);
    location.hash = '#/emissions';
    await settle(600);
    const page = document.querySelector('#detail .shows-page')!;
    const tv = page.querySelector('#sv-tv-grid')!;
    // Émission du guide sans fiche TMDB : rien à vérifier dans les extensions, donc pas sur la page Replay et émissions.
    expect(tv.querySelector('[data-showopen^="epg:"]')).toBeNull();
    // Le Grand Quiz porte le nom d'une émission TMDB : fiche TMDB. Film et programme terminé : absents.
    expect(tv.querySelector('[data-showopen="3001"] .card-title')!.textContent).toBe('Le Grand Quiz du Dimanche');
    expect(page.textContent).not.toContain('Un Film Quelconque');
    expect(page.textContent).not.toContain('Émission terminée');
    // Onglets : seulement les genres des émissions affichées (le magazine du guide, retiré, n'en ajoute pas).
    expect(Array.from(page.querySelectorAll('.sv-tab')).map((t) => t.textContent)).toEqual(['Tout', 'Téléréalité', 'Divertissement']);
    const searched = calls.filter((c) => c.includes('/lt/tmdb/search/tv')).map((c) => new URL(c).searchParams.get('query'));
    expect(searched).toEqual(expect.arrayContaining(['Le Grand Quiz du Dimanche', 'Les Enquêtes du soir']));
    expect(searched).not.toContain('Un Film Quelconque');
    location.hash = '#/emission/epg:enquetes-du-soir'; // sa fiche reste ouverte depuis le guide et « Ce soir »
    await settle(500);
    const f = document.querySelector('#detail .show-fiche')!;
    expect(f.querySelector('#f-title')!.textContent).toBe('Les Enquêtes du soir');
    expect(f.querySelector('.sf-kicker')!.textContent).toBe('Émission TV · Magazine d’information');
    expect(f.querySelector('.sf-syn')!.textContent).toBe('Une <i>enquête</i>.'); // texte du guide échappé
    expect(f.querySelector('.sf-syn i')).toBeNull();
    expect(f.querySelector('.f-bg img')!.getAttribute('src')).toBe('https://img.example/enq.jpg');
    expect(f.querySelector('#show-next')!.hasAttribute('hidden')).toBe(false);
    expect(f.querySelector('#show-next')!.textContent).toContain('Prochaine diffusion');
    expect(f.querySelectorAll('.sf-airs-list .sf-air')).toHaveLength(2);
    expect(f.querySelector('#show-past')).toBeNull(); // pas d'épisodes ni de casting ni de fournisseurs sans fiche TMDB
    expect(f.querySelector('#sf-h-cast')).toBeNull();
    expect(f.querySelector('#show-where')).toBeNull();
    expect(f.querySelector('.sf-actions [data-showwatch]')).toBeNull(); // pas de direct en cours
    location.hash = '#/emission/epg:nexiste-pas';
    await settle(300);
    expect(document.querySelector('#detail')!.textContent).toContain('Cette émission n’est plus au programme.');
  });

  it('page Émissions TV : un clic sur un genre pendant « Voir plus » garde le bouton occupé, sans doublon', async () => {
    resetShowsCache();
    location.hash = '#/';
    await settle(100);
    location.hash = '#/emissions';
    await settle(600);
    const zone = document.querySelector('#detail #sv-zone')!;
    const typedPages = () => calls.filter((c) => c.includes('with_type=1%7C3%7C5%7C0')).map((c) => new URL(c).searchParams.get('page'));
    const before = typedPages().length;
    clearCache(); // les pages 4 et 5 sont dans le cache client depuis le test « Voir plus » : elles doivent repartir sur le réseau
    let release: () => void = () => undefined;
    moreGate = new Promise<void>((resolve) => { release = () => resolve(); });
    (zone.querySelector('#sv-more') as HTMLElement).click();
    await settle(50);
    expect(typedPages().slice(before)).toEqual(['4', '5']); // chargement en cours
    const tab = Array.from(document.querySelectorAll<HTMLElement>('#detail .sv-tab')).find((t) => t.textContent === 'Téléréalité')!;
    tab.click(); // la zone est redessinée pendant le chargement
    await settle(50);
    const busy = zone.querySelector<HTMLButtonElement>('#sv-more')!;
    expect(busy).not.toBeNull();
    expect(busy.disabled).toBe(true);
    expect(busy.textContent).toBe('Chargement…');
    busy.click(); // ignoré : aucun second chargement
    await settle(50);
    release();
    moreGate = null;
    await settle(300);
    expect(typedPages().slice(before)).toEqual(['4', '5']);
    const ids = Array.from(zone.querySelectorAll('#sv-stream-grid .show-card')).map((c) => c.getAttribute('data-showopen'));
    expect(ids).toEqual(['2005']); // Téléréalité seulement, une seule fois
    expect(new Set(ids).size).toBe(ids.length);
    const more = zone.querySelector<HTMLButtonElement>('#sv-more')!;
    expect(more.disabled).toBe(false);
    expect(more.textContent).toBe('Voir plus d’émissions');
  });
});
