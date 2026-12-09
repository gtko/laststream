import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { decodeEntities, idList, parseChannelInput, parseChannelPage, parseTwitchPage, parseTwitchSearch, parseTwitchStreams, parseYoutubeFeed, parseYoutubeSearch, TW_LOGIN_PATTERN, YT_ID_PATTERN } from '../src/lt/channels.js';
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

describe('parseChannelPage', () => {
  it('lit identifiant canonique, nom et image', () => {
    const html = `<link rel="canonical" href="https://www.youtube.com/channel/${CH}"><meta property="og:title" content="Science &amp; Co"><meta property="og:image" content="https://yt3.googleusercontent.com/abc=s900">`;
    expect(parseChannelPage(html)).toEqual({ platform: 'yt', id: CH, name: 'Science & Co', avatar: 'https://yt3.googleusercontent.com/abc=s900' });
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
