import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { parseTwitchSchedule, parseYoutubeUpcoming, upcomingWindow, type ChannelUpcoming } from '../src/lt/channelsUpcoming.js';
import { fakeLookup, json, mockUpstream, type MockUpstream, type RunningApp, startApp, tokenFor } from './lt-harness.js';

const CH = 'UCsXVk37bltHxD1rDPwtNM8Q';
const NOW = Date.parse('2026-12-09T18:00:00Z');
const inH = (h: number) => new Date(Date.now() + h * 3600e3).toISOString();

const entry = (id: string, title: string, views: number) => `<entry>
  <id>yt:video:${id}</id><yt:videoId>${id}</yt:videoId><yt:channelId>${CH}</yt:channelId>
  <title>${title}</title><link rel="alternate" href="https://www.youtube.com/watch?v=${id}"/>
  <author><name>Skyrock</name></author><published>2026-12-09T10:00:00+00:00</published>
  <media:group><media:community><media:statistics views="${views}"/></media:community></media:group>
</entry>`;
const feed = (entries: string) => `<feed><title>Skyrock</title>${entries}</feed>`;
const watchPage = (secs: number, live = true) =>
  `<script>var ytInitialPlayerResponse = {"videoDetails":{"isLiveContent":${live},"isUpcoming":true},"playabilityStatus":{"liveStreamability":{"liveStreamabilityRenderer":{"offlineSlate":{"liveStreamOfflineSlateRenderer":{"scheduledStartTime":"${secs}"}}}}}};</script>`;

const item = (id: string, start: string, platform: 'yt' | 'tw' = 'yt'): ChannelUpcoming => ({ platform, id, channelId: CH, channel: 'c', title: id, start, category: '', thumb: '', premiere: false });

describe('parseYoutubeUpcoming', () => {
  it('lit l heure prévue et repère une première', () => {
    expect(parseYoutubeUpcoming(watchPage(1796842500))).toEqual({ start: '2026-12-09T18:55:00.000Z', premiere: false });
    expect(parseYoutubeUpcoming(watchPage(1796842500, false))?.premiere).toBe(true);
  });
  it('se replie sur startTimestamp', () => {
    const html = '"isUpcoming":true,"liveBroadcastDetails":{"isLiveNow":false,"startTimestamp":"2026-12-09T18:55:00+00:00"}';
    expect(parseYoutubeUpcoming(html)?.start).toBe('2026-12-09T18:55:00.000Z');
  });
  it('null pour une vidéo déjà diffusée ou sans heure', () => {
    expect(parseYoutubeUpcoming('"isUpcoming":false,"scheduledStartTime":"1796842500"')).toBeNull();
    expect(parseYoutubeUpcoming('"isUpcoming":true')).toBeNull();
  });
});

describe('parseTwitchSchedule', () => {
  it('garde les créneaux valides, sans les annulés', () => {
    const body = {
      data: {
        broadcaster_name: 'ZeratoR',
        segments: [
          { id: 's1', start_time: '2026-12-10T19:00:00Z', title: 'ZEVENT  recap', category: { name: 'Just Chatting' }, canceled_until: null },
          { id: 's2', start_time: '2026-12-11T19:00:00Z', title: 'annulé', canceled_until: '2026-12-12T00:00:00Z' },
          { id: 's3', start_time: 'pas une date' },
          'n importe quoi',
        ],
      },
    };
    expect(parseTwitchSchedule(body, 'zerator')).toEqual([
      { platform: 'tw', id: 's1', channelId: 'zerator', channel: 'ZeratoR', title: 'ZEVENT recap', start: '2026-12-10T19:00:00.000Z', category: 'Just Chatting', thumb: '', premiere: false },
    ]);
  });
  it('planning vide ou absent', () => {
    expect(parseTwitchSchedule(null, 'x')).toEqual([]);
    expect(parseTwitchSchedule({ data: { segments: null } }, 'x')).toEqual([]);
  });
});

describe('upcomingWindow', () => {
  it('garde les 7 prochains jours, triés, sans doublon', () => {
    const at = (h: number) => new Date(NOW + h * 3600e3).toISOString();
    const out = upcomingWindow([item('b', at(30)), item('a', at(2)), item('a', at(2)), item('old', at(-1)), item('late', at(-0.1)), item('far', at(24 * 8)), item('a', at(2), 'tw')], NOW);
    expect(out.map((i) => i.platform + i.id)).toEqual(['ytlate', 'yta', 'twa', 'ytb']);
  });
});

describe('route /channels/upcoming', () => {
  let upstream: MockUpstream;
  let app: RunningApp;
  const config = tokenFor({});
  const secs = () => Math.round(Date.now() / 1000) + 3 * 3600;
  beforeAll(async () => {
    vi.stubEnv('LASTADDON_CHAINES', '1');
    vi.stubEnv('TWITCH_CLIENT_ID', 'cid');
    vi.stubEnv('TWITCH_CLIENT_SECRET', 'sec');
    upstream = mockUpstream({
      'https://www.youtube.com/feeds/videos.xml': () => new Response(feed(entry('upcomingAAA', 'Planète Rap en direct', 0) + entry('newvideoBBB', 'Clip', 0) + entry('oldvideoCCC', 'Vue', 1200)), { status: 200 }),
      'https://www.youtube.com/watch': (call) => new Response(call.url.search.includes('upcomingAAA') ? watchPage(secs()) : '"isUpcoming":false', { status: 200 }),
      'https://id.twitch.tv/oauth2/token': () => json({ access_token: 'tok', expires_in: 3600 }),
      'https://api.twitch.tv/helix/users': () => json({ data: [{ login: 'zerator', id: '41719107' }, { login: 'rien', id: '2' }] }),
      'https://api.twitch.tv/helix/schedule': (call) =>
        call.url.search.includes('41719107')
          ? json({ data: { broadcaster_name: 'ZeratoR', segments: [{ id: 'seg1', start_time: inH(26), title: 'Soirée', category: { name: 'Minecraft' } }] } })
          : new Response('{"error":"Not Found"}', { status: 404 }),
    });
    app = await startApp({ fetch: upstream.fetch, lookupHost: fakeLookup() });
  });
  afterAll(async () => {
    vi.unstubAllEnvs();
    await app.close();
  });

  it('renvoie le live YouTube programmé et le planning Twitch, dans l ordre', async () => {
    const res = await fetch(`${app.baseUrl}/${config}/lt/channels/upcoming?yt=${CH}&tw=zerator,rien,inconnu`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { items: ChannelUpcoming[]; twitch: boolean };
    expect(body.twitch).toBe(true);
    expect(body.items.map((i) => [i.platform, i.id, i.channel])).toEqual([['yt', 'upcomingAAA', 'Skyrock'], ['tw', 'seg1', 'ZeratoR']]);
    expect(body.items[1]?.category).toBe('Minecraft');
  });

  it('sans chaîne : liste vide', async () => {
    const body = (await (await fetch(`${app.baseUrl}/${config}/lt/channels/upcoming`)).json()) as { items: unknown[] };
    expect(body.items).toEqual([]);
  });
});
