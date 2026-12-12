// Écrans du parcours télécommande (scripts/tvnav/run.mjs) et réponses réseau en plus du catalogue factice des tests
// visuels : épisodes d'une saison (les deux derniers à venir : cartes « Bientôt »), sorties de la semaine (les données de démo n'en ont pas).
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const SETTINGS = ['playback', 'audio', 'appearance', 'home', 'family', 'sources', 'device', 'account'];

/** Commandes « souris » sautées par la télécommande : lues dans src/remote/spatial.ts (une seule vérité). */
export const REMOTE_SKIP = (() => {
  const src = readFileSync(resolve(import.meta.dirname, '../../src/remote/spatial.ts'), 'utf8');
  const m = /export const REMOTE_SKIP = '([^']+)'/.exec(src);
  if (!m) throw new Error('REMOTE_SKIP introuvable dans src/remote/spatial.ts');
  return m[1];
})();

const day = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return d.toISOString().slice(0, 10); };
const monday = -((new Date().getDay() + 6) % 7);
const titles = ['Wildwood', 'Le Chat Chapeauté', 'Les Dimanches', 'Savage Mountain', 'Mortal Kombat II', 'Bad Day', 'Animal Totem', 'Pour l’éternité'];
const movies = titles.map((t, i) => ({ id: 900000 + i, title: t, original_title: t, original_language: 'fr', poster_path: '/p' + i + '.jpg', backdrop_path: '/b' + i + '.jpg', release_date: day(monday + (i % 7)), vote_average: 7, popularity: 100 - i }));

function json(route, body) {
  route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(body) });
  return true;
}

/** Compte factice à 11 profils (écrans « Qui regarde ? » et « Modifier le profil », hors mode démo). */
const NAMES = ['Grégoire', 'Alex', 'Léo', 'Camille', 'Sam', 'Nina', 'Hugo', 'Lou', 'Jade', 'Tom', 'Zoé'];
const COLORS = ['#ff5a36', '#3fa9f5', '#7ac943', '#ff7bac', '#ffd400', '#9b59b6', '#1abc9c', '#e67e22', '#e74c3c', '#2ecc71', '#34495e'];
const profiles = NAMES.map((name, i) => ({ id: 'p' + i, name, avatarColor: COLORS[i], avatar: null, isKid: i === 2, kidMaxAge: i === 2 ? 12 : null, hasPin: false, allowedCatalogs: [], isMainProfile: i === 0, createdAt: '2024-01-01T00:00:00Z' }));

/** Chaînes suivies (Streaming) : 6 YouTube et 1 Twitch, et leurs nouvelles vidéos (le mode démo n'en a pas). */
const ytIds = ['Nota Bene', 'Bazar du Grenier', 'Sylvain Lyve', 'EGO', 'LEGEND', 'Vision IA'].map((n, i) => ({ p: 'yt', id: 'UC' + String(i).repeat(22), n }));
const followed = [...ytIds, { p: 'tw', id: 'antoinedaniel', n: 'antoinedaniel' }];
const ytVideos = Array.from({ length: 14 }, (_, i) => ({ platform: 'yt', id: ('vid' + i + 'xxxxxxxxxx').slice(0, 11), title: 'Vidéo numéro ' + (i + 1), channelId: ytIds[i % 6].id, channel: ytIds[i % 6].n, published: new Date(Date.now() - i * 36e5 * 7).toISOString(), thumb: 'https://image.tmdb.org/t/p/w500/v' + i + '.jpg', views: 1000 }));
/**
 * Avant le chargement de la page : chaînes suivies du profil de démo, posées dans le stockage en mémoire que le mode démo
 * substitue à localStorage (src/demoBoot.ts) dès qu'il est créé.
 */
const seedStorage = (entries) => {
  const define = Object.defineProperty;
  Object.defineProperty = function seed(o, k, d) {
    const r = define.call(this, o, k, d);
    if (o === globalThis && k === 'localStorage' && d && d.value) for (const [key, v] of Object.entries(entries)) d.value.setItem(key, JSON.stringify(v));
    return r;
  };
};

/**
 * Réglages › Sources remplis : la démo ne peut pas lire de configuration (POST bloqué), on répond donc dans la page à
 * /config/decode (5 extensions, dont 3 coupées) et aux manifests ; un serveur Jellyfin est posé dans le stockage.
 */
const fakeSources = ({ names, server }) => {
  const real = globalThis.fetch;
  const reply = (body) => Promise.resolve(new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } }));
  const pinned = (input, init) => {
    const u = String((input && input.url) || input);
    if (/\/config\/decode$/.test(u)) return reply({ sources: names.map((n, i) => ({ type: 'upstream', name: n, url: 'https://addon' + i + '.test/manifest.json', enabled: i % 2 === 1 })) });
    const m = /^https:\/\/addon(\d)\.test\/(.*)$/.exec(u);
    if (m) return reply(m[2] === 'manifest.json' ? { id: 'a' + m[1], name: names[m[1]], version: '1.0.' + m[1], description: 'Extension de test', types: ['movie', 'series'], resources: ['stream'], behaviorHints: { configurable: true } } : { streams: [] });
    return real.call(globalThis, input, init);
  };
  // Le garde-fou de la démo remplace fetch au démarrage : il garde ici celui-ci.
  Object.defineProperty(globalThis, 'fetch', { configurable: true, get: () => pinned, set: () => {} });
  const define = Object.defineProperty;
  Object.defineProperty = function seed(o, k, d) {
    const r = define.call(this, o, k, d);
    if (o === globalThis && k === 'localStorage' && d && d.value) d.value.setItem('ls.mediaServers.v1', JSON.stringify([server]));
    return r;
  };
};
const SOURCES_SEED = { names: ['UwU-FR', 'Lumio', 'streamfusion', 'loostream', 'Torrentio AD'], server: { id: 'jf1', kind: 'jellyfin', name: 'Jellyfin du salon', url: 'http://192.168.1.20:8096', token: 't', userId: 'u', enabled: true } };

export const tvScreens = {
  /** Réponses en plus : appelée avant le réseau factice ; vrai si la requête est traitée. */
  extra(route, url) {
    const p = url.pathname;
    if (/\/lt\/channels\/feed$/.test(p)) return json(route, { videos: ytVideos, lives: [], names: {}, twitch: true, partial: false });
    if (/\/lt\/channels\/upcoming$/.test(p)) return json(route, { items: [] });
    if (p === '/user/me') return json(route, { account: { id: 'a1', username: 'gregoire', role: 'owner' }, lockedProfileId: null });
    if (p === '/user/profiles') return json(route, { profiles });
    // Fiche complète (casting, vidéos, saga, titres similaires) : là où haut / bas partaient de côté sur la fiche.
    if (/\/lt\/tmdb\/movie\/4242$/.test(p)) {
      const film = (i) => ({ id: 5000 + i, title: 'Film voisin ' + i, poster_path: '/v' + i + '.jpg', backdrop_path: '/b' + i + '.jpg', release_date: '2021-0' + ((i % 9) + 1) + '-01', vote_average: 7.5, vote_count: 900, popularity: 80 - i, genre_ids: [878] });
      return json(route, { id: 4242, title: 'Dune voisin', original_title: 'Dune voisin', original_language: 'en', overview: 'Une fiche longue pour la télécommande.', tagline: 'Test', release_date: '2024-02-27', runtime: 166, genres: [{ id: 878, name: 'Science-Fiction' }], vote_average: 8.1, vote_count: 6000, poster_path: '/dune.jpg', backdrop_path: '/duneb.jpg',
        belongs_to_collection: { id: 726871, name: 'Dune - Saga', poster_path: '/c.jpg', backdrop_path: '/cb.jpg' },
        credits: { cast: Array.from({ length: 16 }, (_, i) => ({ id: 900 + i, name: i === 1 ? 'Tony Leung Chiu-Wai Grand Nom' : 'Acteur ' + i, character: 'Rôle ' + i, profile_path: '/a' + i + '.jpg', order: i })), crew: [{ id: 1, name: 'Réalisatrice', job: 'Director', department: 'Directing' }] },
        videos: { results: Array.from({ length: 8 }, (_, i) => ({ key: ('vid' + i + 'abcdefghij').slice(0, 11), site: 'YouTube', type: i ? 'Featurette' : 'Trailer', name: 'Vidéo ' + i, iso_639_1: 'fr', official: true, published_at: '2024-01-0' + (i + 1) + 'T00:00:00Z' })) },
        images: { logos: [], backdrops: [], posters: [] }, external_ids: {}, release_dates: { results: [] }, 'watch/providers': { results: {} },
        similar: { results: Array.from({ length: 12 }, (_, i) => film(i)) }, recommendations: { results: Array.from({ length: 12 }, (_, i) => film(i + 20)) } });
    }
    if (/\/lt\/tmdb\/collection\/726871$/.test(p)) return json(route, { id: 726871, name: 'Dune - Saga', parts: [{ id: 4241, title: 'Dune premier', poster_path: '/d1.jpg', release_date: '2021-09-15' }, { id: 4242, title: 'Dune voisin', poster_path: '/dune.jpg', release_date: '2024-02-27' }] });
    if (/\/lt\/tmdb\/person\/\d+$/.test(p)) {
      const credit = (i, type) => ({ id: 1000 + i, media_type: type, title: 'Film ' + i, name: 'Série ' + i, character: 'Rôle ' + i, poster_path: '/p' + i + '.jpg', release_date: '201' + (i % 10) + '-05-01', first_air_date: '201' + (i % 10) + '-05-01', popularity: 50 - i, vote_average: 7, vote_count: 900 });
      return json(route, { id: Number(p.split('/').at(-1)), name: 'Jason Momoa', known_for_department: 'Acting', birthday: '1979-08-01', place_of_birth: 'Honolulu, Hawaii, USA', biography: 'Acteur né à Honolulu.', profile_path: '/momoa.jpg',
        combined_credits: { cast: Array.from({ length: 12 }, (_, i) => credit(i, i % 3 ? 'movie' : 'tv')), crew: [] }, images: { profiles: [] }, external_ids: {}, tagged_images: { results: [] } });
    }
    if (/\/lt\/tmdb\/tv\/\d+\/season\/\d+$/.test(p)) {
      const n = Number(p.split('/').at(-1));
      const episodes = [1, 2, 3, 4, 5, 6].map((e) => ({ episode_number: e, season_number: n, name: 'Épisode ' + e, overview: 'Résumé de l’épisode ' + e, air_date: e > 4 ? day(20 + e * 7) : '2024-01-0' + e, runtime: 48, still_path: '/s' + e + '.jpg' }));
      return json(route, { season_number: n, episodes });
    }
    if (/\/lt\/tmdb\/discover\/movie$/.test(p)) return json(route, { results: url.searchParams.get('with_release_type') === '4' ? movies.slice(4) : movies.slice(0, 4) });
    if (/\/lt\/tmdb\/discover\/tv$/.test(p)) return json(route, { results: [] });
    const m = /\/lt\/tmdb\/movie\/(9000\d\d)$/.exec(p);
    if (m) {
      const i = Number(m[1]) - 900000;
      const mv = movies[i];
      return json(route, { ...mv, release_dates: { results: [{ iso_3166_1: 'FR', release_dates: [{ type: i < 4 ? 3 : 4, release_date: mv.release_date + 'T00:00:00Z' }] }] } });
    }
    return false;
  },
  /** id, adresse, sélecteur attendu, rangées à parcourir de gauche à droite (premier élément focalisé). */
  list: [
    { id: 'accueil', hash: '#/', ready: '.row-title', rows: ['#reprendre .row [tabindex], #reprendre .row button, #reprendre .row a', '#semaine .wk-card'] },
    { id: 'fiche-film', hash: '#/movie/1001', ready: '#detail h1' },
    // Fiche complète (faux TMDB : casting, vidéos, saga avec le film en cours, titres similaires) : haut / bas gardent la colonne.
    { id: 'fiche-complete', hash: '#/movie/4242', ready: '#detail h1', readyAfter: '#detail .cast' },
    // Film marqué vu (menu « … ») : « Ta note » en étoiles (curseur ← →) ; haut / bas doivent en sortir.
    { id: 'fiche-note', hash: '#/movie/1001', ready: '#detail [data-fiche-more]', clicks: ['#detail [data-fiche-more]', '[data-ctx="seen"]', '.rate-pop [data-rate-close]'], readyAfter: '#detail [data-stars][role="slider"]', through: ['#detail [data-stars][role="slider"]'] },
    { id: 'personne', hash: '#/person/117642', ready: '.pp-follow [data-follow]', through: ['.pp-follow [data-follow]'] },
    { id: 'fiche-serie', hash: '#/tv/2001', ready: '#detail h1', rows: ['#f-eplist .ep-main'] },
    { id: 'films', hash: '#/films', ready: '#detail .row-title' },
    { id: 'series', hash: '#/series', ready: '#detail .row-title' },
    { id: 'documentaires', hash: '#/documentaires', ready: '#detail h1' },
    { id: 'tv', hash: '#/tele', ready: '#detail h1' },
    // Guide TV : catégories à gauche, grille des programmes (chaînes TNT factices du réseau des tests visuels).
    { id: 'tv-guide', hash: '#/tv-live', ready: '.epg-row .epg-cell', rows: ['#epg-rows .epg-row:first-child :is(.epg-ch, .epg-cell)'] },
    { id: 'streaming', hash: '#/streaming', ready: '#detail h1' },
    { id: 'streaming-chaines', hash: '#/streaming', ready: '.st-avas', init: [seedStorage, { 'laststream.channels.demo-alex': followed }], rows: ['.st-avas .st-ava-b', '.st-row:has(#st-new-h) .ch-thumb'] },
    { id: 'ma-liste', hash: '#/library', ready: '#detail h1' },
    { id: 'accueil-modifier', hash: '#/accueil/modifier', ready: '#he-list .he-row' },
    // Gauche depuis les résultats (1re tendance) : retour au clavier à l'écran, jamais le menu par-dessus le clavier.
    { id: 'recherche', hash: '#/search', ready: '#detail', init: [seedStorage, { 'laststream.search.recent:demo-alex': ['raipo', 'star wars'] }], readyAfter: '.srch-trend .card', hops: [{ from: '.srch-trend .card', key: 'ArrowLeft', to: '.tvs-kb *' }, { from: '#search-input', key: 'ArrowDown', to: '.tvs-kb button' }] },
    { id: 'scenes-cultes', hash: '#/scenes', ready: '#detail' },
    { id: 'telechargements', hash: '#/downloads', ready: '#detail' },
    { id: 'fonctions', hash: '#/fonctions', ready: '#detail' },
    // Compte factice (hors démo) : « Qui regarde ? » à 11 profils, puis « Modifier le profil » via Gérer les profils.
    { id: 'qui-regarde', query: '?whoauto=0', hash: '#/', ready: '.pf-grid .pf' },
    { id: 'profil-modifier', query: '?whoauto=0', hash: '#/', ready: '[data-pf-manage]', clicks: ['[data-pf-manage]', '.pf'], readyAfter: '#pfe-name' },
    // Réglages : la page s'ouvre sur le menu de gauche ; le 1er Droite y pose le focus, le 2e entre dans le panneau, que Bas parcourt jusqu'en bas.
    ...SETTINGS.map((c) => ({ id: 'reglages-' + c, hash: '#/settings/' + c, ready: '#detail', start: ['ArrowRight'] })),
    // Sources remplies : une ligne = un arrêt (jamais la poignée, la roue, « … » ni l'interrupteur), jusqu'à « TV et chaînes ».
    { id: 'reglages-sources-liste', hash: '#/settings/sources', ready: '#set-sources [data-src-row]', init: [fakeSources, SOURCES_SEED], start: ['ArrowRight'], through: ['#set-sources .src-card-media [data-src-row]', '#set-sources .src-card:last-child [data-src-row]', '[data-tv-fast]'] },
  ],
};
