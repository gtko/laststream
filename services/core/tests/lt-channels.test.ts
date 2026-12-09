import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { decodeEntities, idList, mergeChannelVideos, parseChannelAvatar, parseChannelInput, parseChannelPage, parseTwitchPage, parseTwitchSearch, parseTwitchStreams, parseYoutubeFeed, parseYoutubeSearch, parseYoutubeUploads, relativeAge, TW_LOGIN_PATTERN, YT_ID_PATTERN } from '../src/lt/channels.js';
import { fakeLookup, json, mockUpstream, type MockUpstream, type RunningApp, startApp, tokenFor } from './lt-harness.js';

const CH = 'UCsXVk37bltHxD1rDPwtNM8Q';
const CH2 = 'UC0intLFzLaudFG-xAvUEO-A';

const entry = (id: string, title: string, published: string, extra = '') => `<entry>
  <id>yt:video:${id}</id><yt:videoId>${id}</yt:videoId><yt:channelId>${CH}</yt:channelId>
  <title>${title}</title><link rel="alternate" href="https://www.youtube.com/${extra === 'short' ? 'shorts/' + id : 'watch?v=' + id}"/>
  <author><name>Kurzgesagt &amp; co</name><uri>https://www.youtube.com/channel/${CH}</uri></author>
  <published>${published}</published><updated>${published}</updated>
  <media:group><media:title>${title}</media:title><media:community><media:statistics views="1234"/></media:community></media:group>
</entry>`;

const feed = (entries: string) => `<?xml version="1.0" encoding="UTF-8"?><feed xmlns:yt="http://www.youtube.com/xml/schemas/2015"><title>Kurzgesagt &amp; co</title>${entries}</feed>`;


const lockup = (id: string, title: string, age: string, views = '1 234 vues') => ({
  lockupViewModel: {
    contentId: id,
    contentType: 'LOCKUP_CONTENT_TYPE_VIDEO',
    metadata: { lockupMetadataViewModel: { title: { content: title }, metadata: { contentMetadataViewModel: { metadataRows: [
      { metadataParts: [{ text: { content: 'Science' } }] },
      { metadataParts: [{ text: { content: '1,2 k' }, accessibilityLabel: views }, { text: { content: age }, accessibilityLabel: age }] },
    ] } } } },
  },
});
const uploadsPage = (items: unknown[]) => `<script>var ytInitialData = ${JSON.stringify({ contents: { a: [{ b: items }] } })};</script>`;
const NOW = Date.parse('2026-12-09T12:00:00Z');

describe('relativeAge', () => {
  it('lit le français et l anglais', () => {
    expect(relativeAge('il y a 11 minutes')).toBe(11 * 60e3);
    expect(relativeAge('il y a 1 h')).toBe(3600e3);
    expect(relativeAge('Diffusé il y a 3 jours')).toBe(3 * 86400e3);
    expect(relativeAge('il y a 2 semaines')).toBe(14 * 86400e3);
    expect(relativeAge('il y a 4 mois')).toBe(120 * 86400e3);
    expect(relativeAge('il y a 2 ans')).toBe(730 * 86400e3);
    expect(relativeAge('5 months ago')).toBe(150 * 86400e3);
    expect(relativeAge('1 year ago')).toBe(365 * 86400e3);
  });
  it('null sans date relative', () => {
    expect(relativeAge('Première le 12/12')).toBeNull();
    expect(relativeAge('il y a longtemps')).toBeNull();
    expect(relativeAge('il y a 3 trucs')).toBeNull();
  });
});

describe('parseYoutubeUploads', () => {
  it('lit les vidéos de la page Vidéos, dans l ordre de la chaîne', () => {
    const html = uploadsPage([lockup('aaaaaaaaaaa', 'Neuve', 'il y a 2 jours'), lockup('bbbbbbbbbbb', 'Même jour', 'il y a 2 jours', '8 vues'), lockup('ccccccccccc', 'Vieille', 'il y a 1 an'), lockup('bad', 'x', 'il y a 1 an'), lockup('ddddddddddd', 'Bientôt', 'Première demain')]);
    const out = parseYoutubeUploads(html, CH, NOW);
    expect(out.map((v) => v.id)).toEqual(['aaaaaaaaaaa', 'bbbbbbbbbbb', 'ccccccccccc']);
    expect(out[0]).toMatchObject({ title: 'Neuve', channel: 'Science', channelId: CH, views: 1234, thumb: 'https://i.ytimg.com/vi/aaaaaaaaaaa/mqdefault.jpg' });
    expect(out[1]?.views).toBe(8);
    expect(Date.parse(out[0]?.published ?? '')).toBeGreaterThan(Date.parse(out[1]?.published ?? ''));
    expect(out[2]?.published.startsWith('2025-12-09')).toBe(true);
  });
  it('lit aussi l ancien bloc playlistVideoRenderer', () => {
    const html = uploadsPage([{ playlistVideoRenderer: { videoId: 'eeeeeeeeeee', title: { runs: [{ text: 'Ancienne' }] }, shortBylineText: { runs: [{ text: 'Science' }] }, videoInfo: { runs: [{ text: '12 vues' }, { text: ' • ' }, { text: 'il y a 3 semaines' }] } } }]);
    expect(parseYoutubeUploads(html, CH, NOW)).toMatchObject([{ id: 'eeeeeeeeeee', title: 'Ancienne', channel: 'Science', views: 12 }]);
  });
  it('page illisible : rien', () => {
    expect(parseYoutubeUploads('<html></html>', CH, NOW)).toEqual([]);
  });
});

describe('mergeChannelVideos', () => {
  it('garde la première version d une vidéo et trie de la plus récente à la plus ancienne', () => {
    const v = (id: string, published: string, title = id) => ({ platform: 'yt' as const, id, title, channelId: CH, channel: 'S', published, thumb: '', views: null });
    const out = mergeChannelVideos([[v('bbbbbbbbbbb', '2026-12-01T00:00:00.000Z', 'rss')], [v('bbbbbbbbbbb', '2026-11-30T00:00:00.000Z', 'page'), v('aaaaaaaaaaa', '2026-11-01T00:00:00.000Z'), v('ccccccccccc', '2026-11-01T00:00:00.000Z')]]);
    expect(out.map((x) => x.id)).toEqual(['bbbbbbbbbbb', 'aaaaaaaaaaa', 'ccccccccccc']);
    expect(out[0]?.title).toBe('rss');
  });
});

describe('parseYoutubeFeed', () => {
  it('lit les vidéos, les plus récentes d abord, sans les Shorts', () => {
    const xml = feed(
      entry('aaaaaaaaaaa', 'Vieille', '2026-11-01T10:00:00+00:00') +
        entry('bbbbbbbbbbb', 'Récente &quot;top&quot;', '2026-12-01T10:00:00+00:00') +
        entry('ccccccccccc', 'Un short', '2026-12-02T10:00:00+00:00', 'short'),
    );
    const out = parseYoutubeFeed(xml);
    expect(out.name).toBe('Kurzgesagt & co');
    expect(out.videos.map((v) => v.id)).toEqual(['bbbbbbbbbbb', 'aaaaaaaaaaa']);
    expect(out.videos[0]).toMatchObject({ title: 'Récente "top"', channel: 'Kurzgesagt & co', channelId: CH, views: 1234, thumb: 'https://i.ytimg.com/vi/bbbbbbbbbbb/mqdefault.jpg' });
  });

  it('ignore une entrée mal formée', () => {
    expect(parseYoutubeFeed(feed('<entry><yt:videoId>x</yt:videoId></entry>')).videos).toEqual([]);
  });
});

describe('parseChannelInput', () => {
  it('reconnaît adresses, @pseudos et identifiants', () => {
    expect(parseChannelInput('https://www.youtube.com/@ScienceEtonnante', 'yt')).toEqual({ platform: 'yt', kind: 'handle', value: 'ScienceEtonnante' });
    expect(parseChannelInput('youtube.com/channel/' + CH, 'yt')).toEqual({ platform: 'yt', kind: 'id', value: CH });
    expect(parseChannelInput('https://m.youtube.com/c/Kurzgesagt', 'yt')).toEqual({ platform: 'yt', kind: 'path', value: 'c/Kurzgesagt' });
    expect(parseChannelInput('@hugodecrypte', 'yt')).toEqual({ platform: 'yt', kind: 'handle', value: 'hugodecrypte' });
    expect(parseChannelInput('https://www.twitch.tv/ZeratoR', 'yt')).toEqual({ platform: 'tw', kind: 'login', value: 'zerator' });
    expect(parseChannelInput('ZeratoR', 'tw')).toEqual({ platform: 'tw', kind: 'login', value: 'zerator' });
    expect(parseChannelInput(CH, 'tw')).toEqual({ platform: 'yt', kind: 'id', value: CH });
  });

  it('refuse le reste', () => {
    expect(parseChannelInput('', 'yt')).toBeNull();
    expect(parseChannelInput('https://example.com/@x', 'yt')).toBeNull();
    expect(parseChannelInput('https://www.youtube.com/watch?v=abc', 'yt')).toBeNull();
    expect(parseChannelInput('https://www.twitch.tv/directory', 'tw')).toBeNull();
    expect(parseChannelInput('a b', 'tw')).toBeNull();
  });
});

describe('parseTwitchPage', () => {
  it("lit l'image de profil de la page publique d'une chaîne Twitch", () => {
    const img = 'https://static-cdn.jtvnw.net/jtv_user_pictures/abc-profile_image-300x300.png';
    expect(parseTwitchPage(`<head><meta property="og:image" content="${img}"/></head>`)).toBe(img);
    expect(parseTwitchPage(`<meta content="${img}" property="og:image">`)).toBe(img);
  });
  it("refuse l'image générique ou une adresse d'ailleurs", () => {
    expect(parseTwitchPage('<meta property="og:image" content="https://static-cdn.jtvnw.net/ttv-static-metadata/twitch_logo3.jpg">')).toBeNull();
    expect(parseTwitchPage('<meta property="og:image" content="https://evil.example/x.png">')).toBeNull();
    expect(parseTwitchPage('<html></html>')).toBeNull();
  });
});

describe('parseChannelAvatar', () => {
  it("trouve l'image sans og:image : twitter:image, thumbnailUrl ou avatar de l'en-tête", () => {
    expect(parseChannelAvatar('<meta name="twitter:image" content="https://yt3.googleusercontent.com/t=s900-c-k">')).toBe('https://yt3.googleusercontent.com/t=s176-c-k');
    expect(parseChannelAvatar('<link itemprop="thumbnailUrl" href="https://yt3.ggpht.com/u=s900">')).toBe('https://yt3.ggpht.com/u=s176');
    expect(parseChannelAvatar('var ytInitialData = {"header":{"avatar":{"thumbnails":[{"url":"https://yt3.googleusercontent.com/v=s88-c"}]}}}')).toBe('https://yt3.googleusercontent.com/v=s176-c');
  });
  it("refuse une image qui n'est pas celle d'une chaîne", () => {
    expect(parseChannelAvatar('<meta property="og:image" content="https://www.youtube.com/img/desktop/yt_1200.png">')).toBeNull();
    expect(parseChannelAvatar('<html></html>')).toBeNull();
  });
});

describe('parseChannelPage', () => {
  it('lit identifiant canonique, nom et image', () => {
    const html = `<link rel="canonical" href="https://www.youtube.com/channel/${CH}"><meta property="og:title" content="Science &amp; Co"><meta property="og:image" content="https://yt3.googleusercontent.com/abc=s900">`;
    expect(parseChannelPage(html)).toEqual({ platform: 'yt', id: CH, name: 'Science & Co', avatar: 'https://yt3.googleusercontent.com/abc=s176' });
    expect(parseChannelPage('<html></html>')).toBeNull();
  });
});

describe('parseTwitchStreams', () => {
  it('garde les lives, du plus regardé au moins regardé', () => {
    const out = parseTwitchStreams([
      { type: 'live', user_login: 'a_b', user_name: 'A_B', title: 'Petit', game_name: 'Jeu', viewer_count: 3, started_at: '2026-12-03T00:00:00Z', thumbnail_url: 'https://static-cdn.jtvnw.net/x-{width}x{height}.jpg' },
      { type: 'live', user_login: 'Zerator', user_name: 'ZeratoR', title: 'Gros', viewer_count: 18000 },
      { type: '', user_login: 'off' },
    ]);
    expect(out.map((l) => l.login)).toEqual(['zerator', 'a_b']);
    expect(out[1]?.thumb).toBe('https://static-cdn.jtvnw.net/x-640x360.jpg');
  });
});

const searchPage = (renderers: unknown[]) =>
  `<html><script>var ytInitialData = ${JSON.stringify({ contents: { twoColumnSearchResultsRenderer: { primaryContents: { sectionListRenderer: { contents: [{ itemSectionRenderer: { contents: renderers } }] } } } } })};</script></html>`;
const channelRenderer = (id: string, title: string, subs: string) => ({
  channelRenderer: {
    channelId: id,
    title: { simpleText: title },
    thumbnail: { thumbnails: [{ url: '//yt3.googleusercontent.com/abc=s88-c-k-c0x00ffffff-no-rj', width: 88 }] },
    subscriberCountText: { simpleText: '@' + title },
    videoCountText: { simpleText: subs },
  },
});

describe('parseYoutubeSearch', () => {
  it('lit les chaînes de ytInitialData, avatar en https agrandi', () => {
    const out = parseYoutubeSearch(searchPage([channelRenderer(CH, 'Science', '1,2 M d’abonnés'), { videoRenderer: { videoId: 'x' } }, channelRenderer(CH, 'Doublon', '1')]));
    expect(out).toEqual([{ platform: 'yt', id: CH, name: 'Science', avatar: 'https://yt3.googleusercontent.com/abc=s176-c-k-c0x00ffffff-no-rj', meta: '1,2 M d’abonnés', live: false }]);
  });
  it('page sans données : aucune chaîne', () => {
    expect(parseYoutubeSearch('<html></html>')).toEqual([]);
  });
});

describe('parseTwitchSearch', () => {
  it('garde login, nom, avatar et état du live', () => {
    const out = parseTwitchSearch([
      { broadcaster_login: 'ZeratoR', display_name: 'ZeratoR', thumbnail_url: 'https://static-cdn.jtvnw.net/a.png', is_live: true, game_name: 'Just Chatting' },
      { broadcaster_login: 'x' },
    ]);
    expect(out).toEqual([{ platform: 'tw', id: 'zerator', name: 'ZeratoR', avatar: 'https://static-cdn.jtvnw.net/a.png', meta: 'Just Chatting', live: true }]);
  });
});

describe('idList et decodeEntities', () => {
  it('filtre, dédoublonne et borne', () => {
    expect(idList(`${CH},bad,${CH},${CH2}`, YT_ID_PATTERN, 5)).toEqual([CH, CH2]);
    expect(idList('A,b,c', TW_LOGIN_PATTERN, 5, true)).toEqual([]);
    expect(idList('abc,Abc,def', TW_LOGIN_PATTERN, 1, true)).toEqual(['abc']);
  });
  it('décode les entités', () => {
    expect(decodeEntities('&#39;a&#x27; &lt;b&gt;')).toBe("'a' <b>");
  });
});

describe('routes /channels', () => {
  let upstream: MockUpstream;
  let app: RunningApp;
  const config = tokenFor({});
  beforeAll(async () => {
    vi.stubEnv('LASTADDON_CHAINES', '1');
    upstream = mockUpstream({
      'https://www.youtube.com/feeds/videos.xml': (call) =>
        call.url.search.includes(CH) ? new Response(feed(entry('bbbbbbbbbbb', 'Récente', '2026-12-01T10:00:00+00:00')), { status: 200 }) : new Response('nope', { status: 404 }),
      'https://www.youtube.com/playlist': (call) =>
        call.url.search.includes('UULF' + CH.slice(2))
          ? new Response(uploadsPage(Array.from({ length: 60 }, (_, i) => lockup(('v' + String(i).padStart(10, '0')).slice(0, 11), 'Vidéo ' + i, 'il y a ' + (i + 1) + ' semaines'))), { status: 200 })
          : new Response('nope', { status: 500 }),
      'https://www.youtube.com/@science': () => new Response(`<link rel="canonical" href="https://www.youtube.com/channel/${CH}"><meta property="og:title" content="Science">`, { status: 200 }),
      'https://api.twitch.tv/helix/streams': () => json({ data: [] }),
      'https://www.youtube.com/results': () => new Response(searchPage([channelRenderer(CH2, 'Histoire', '300 k abonnés')]), { status: 200 }),
      [`https://www.youtube.com/channel/${CH}`]: () => new Response(`<link rel="canonical" href="https://www.youtube.com/channel/${CH}"><meta property="og:title" content="Science"><meta property="og:image" content="https://yt3.googleusercontent.com/ava=s900-c-k-c0x00ffffff-no-rj">`, { status: 200 }),
    });
    app = await startApp({ fetch: upstream.fetch, lookupHost: fakeLookup() });
  });
  afterAll(async () => {
    vi.unstubAllEnvs();
    await app.close();
  });

  it('renvoie les vidéos des chaînes suivies ; Twitch non configuré', async () => {
    const res = await fetch(`${app.baseUrl}/${config}/lt/channels/feed?yt=${CH},${CH2}&tw=zerator`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { videos: { id: string }[]; lives: unknown[]; twitch: boolean; names: Record<string, string> };
    expect(body.videos.map((v) => v.id)).toEqual(['bbbbbbbbbbb']);
    expect(body.names['yt:' + CH]).toBe('Kurzgesagt & co');
    expect(body.lives).toEqual([]);
    expect(body.twitch).toBe(false);
  });

  it('onglet Vidéos : flux et page Vidéos fusionnés, par pages', async () => {
    const first = (await (await fetch(`${app.baseUrl}/${config}/lt/channels/videos?yt=${CH},${CH2}`)).json()) as { videos: { id: string }[]; more: boolean; partial: boolean };
    expect(first.videos).toHaveLength(48);
    expect(first.videos.map((v) => v.id)).toContain('bbbbbbbbbbb');
    expect(first.videos[0]?.id).toBe('v0000000000');
    expect(first.more).toBe(true);
    expect(first.partial).toBe(true);
    const next = (await (await fetch(`${app.baseUrl}/${config}/lt/channels/videos?yt=${CH}&offset=48`)).json()) as { videos: { id: string }[]; more: boolean };
    expect(next.videos).toHaveLength(13);
    expect(next.more).toBe(false);
    expect(new Set([...first.videos, ...next.videos].map((v) => v.id)).size).toBe(61);
  });

  it('résout un @pseudo YouTube et un login Twitch', async () => {
    const yt = (await (await fetch(`${app.baseUrl}/${config}/lt/channels/resolve?q=${encodeURIComponent('@science')}`)).json()) as { id: string; name: string };
    expect(yt).toMatchObject({ id: CH, name: 'Science' });
    const tw = (await (await fetch(`${app.baseUrl}/${config}/lt/channels/resolve?p=tw&q=ZeratoR`)).json()) as { id: string; platform: string };
    expect(tw).toMatchObject({ platform: 'tw', id: 'zerator' });
  });

  it('cherche des chaînes YouTube par leur nom et par thème', async () => {
    const res = await fetch(`${app.baseUrl}/${config}/lt/channels/search?q=histoire`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { hits: { id: string; meta: string }[]; twitch: boolean };
    expect(body.hits).toMatchObject([{ id: CH2, meta: '300 k abonnés' }]);
    const browse = (await (await fetch(`${app.baseUrl}/${config}/lt/channels/browse?p=yt&cat=histoire`)).json()) as { hits: unknown[] };
    expect(browse.hits).toHaveLength(1);
    expect((await fetch(`${app.baseUrl}/${config}/lt/channels/browse?p=yt&cat=nope`)).status).toBe(400);
    expect((await fetch(`${app.baseUrl}/${config}/lt/channels/search?q=a`)).status).toBe(400);
  });

  it('Twitch non configuré : recherche vide, twitch false', async () => {
    const body = (await (await fetch(`${app.baseUrl}/${config}/lt/channels/search?p=tw&q=zerator`)).json()) as { hits: unknown[]; twitch: boolean };
    expect(body).toEqual({ hits: [], twitch: false });
  });

  it('donne l’avatar des chaînes suivies', async () => {
    const body = (await (await fetch(`${app.baseUrl}/${config}/lt/channels/avatars?yt=${CH}&tw=zerator`)).json()) as Record<string, string>;
    expect(body).toEqual({ [CH]: 'https://yt3.googleusercontent.com/ava=s176-c-k-c0x00ffffff-no-rj' });
  });

  it('avatar YouTube par la recherche quand la page de la chaîne ne le donne pas', async () => {
    const body = (await (await fetch(`${app.baseUrl}/${config}/lt/channels/avatars?yt=${CH2}`)).json()) as Record<string, string>;
    expect(body[CH2]).toMatch(/^https:\/\/yt3\.googleusercontent\.com\/abc=s\d+-c-k/);
  });

  it('400 pour une entrée illisible', async () => {
    const res = await fetch(`${app.baseUrl}/${config}/lt/channels/resolve?q=${encodeURIComponent('https://example.com')}`);
    expect(res.status).toBe(400);
  });

  it('404 quand le flag est coupé', async () => {
    vi.stubEnv('LASTADDON_CHAINES', '0');
    const res = await fetch(`${app.baseUrl}/${config}/lt/channels/feed?yt=${CH}`);
    expect(res.status).toBe(404);
    vi.stubEnv('LASTADDON_CHAINES', '1');
  });
});
