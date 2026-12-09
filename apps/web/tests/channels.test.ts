import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  cleanChannels, cleanLater, fitSetting, followChannel, followMany, getChannels, getLaterVideos, isLaterVideo, loadFeed, loadMoreVideos, MAX_CHANNELS, parseTakeoutCsv,
  resetChannelsForTests, toggleLaterVideo, unfollowChannel,
} from '../src/data/channels';
import { flags, resetFlagsForTests } from '../src/data/flags';

const CH = 'UCsXVk37bltHxD1rDPwtNM8Q';
const CH2 = 'UC0intLFzLaudFG-xAvUEO-A';

beforeEach(() => {
  localStorage.clear();
  resetChannelsForTests();
});
afterEach(() => resetChannelsForTests());

describe('listes propres', () => {
  it('garde les chaînes valides, sans doublon, noms coupés', () => {
    const out = cleanChannels([
      { p: 'yt', id: CH, n: 'Une chaîne au nom vraiment beaucoup trop long pour la liste' },
      { p: 'yt', id: CH },
      { p: 'tw', id: 'ZeratoR', n: '' },
      { p: 'tw', id: 'a b' },
      { p: 'xx', id: CH2 },
      null,
    ]);
    expect(out).toEqual([
      { p: 'yt', id: CH, n: 'Une chaîne au nom vraiment beauc' },
      { p: 'tw', id: 'zerator', n: 'zerator' },
    ]);
    expect(cleanChannels('nope')).toEqual([]);
  });

  it('borne les vidéos mises de côté', () => {
    expect(cleanLater([{ id: 'abcdefghijk', t: 'T', c: 'C' }, { id: 'abcdefghijk' }, { id: 'court' }])).toEqual([{ id: 'abcdefghijk', t: 'T', c: 'C' }]);
  });

  it('fitSetting coupe la fin jusqu à tenir dans 4 Ko', () => {
    const big = Array.from({ length: 200 }, (_, i) => ({ p: 'yt', id: CH, n: 'x'.repeat(30) + i }));
    const fit = fitSetting(big);
    expect(fit.length).toBeLessThan(200);
    expect(new TextEncoder().encode(JSON.stringify(fit)).byteLength).toBeLessThanOrEqual(4000);
  });
});

describe('import Google Takeout', () => {
  it('lit subscriptions.csv', () => {
    const csv = 'Channel Id,Channel Url,Channel Title\n' + `${CH},http://www.youtube.com/channel/${CH},Kurzgesagt\r\n${CH2},http://www.youtube.com/channel/${CH2},"Le ""Fossoyeur"""\nligne cassée`;
    expect(parseTakeoutCsv(csv)).toEqual([
      { p: 'yt', id: CH, n: 'Kurzgesagt' },
      { p: 'yt', id: CH2, n: 'Le "Fossoyeur"' },
    ]);
  });
});

describe('suivre et mettre de côté (hors compte : sur l appareil)', () => {
  it('suit, ne suit plus, importe sans doublon', async () => {
    expect(await followChannel({ p: 'yt', id: CH, n: 'A' })).toBe(true);
    expect(await followMany([{ p: 'yt', id: CH, n: 'A' }, { p: 'tw', id: 'zerator', n: 'ZeratoR' }])).toBe(1);
    expect(getChannels().map((c) => c.id)).toEqual([CH, 'zerator']);
    await unfollowChannel('yt', CH);
    resetChannelsForTests();
    expect(getChannels().map((c) => c.id)).toEqual(['zerator']); // relu depuis l'appareil
  });

  it('refuse au-delà du maximum', async () => {
    const many = Array.from({ length: MAX_CHANNELS }, (_, i) => ({ p: 'tw' as const, id: 'user_' + String(i).padStart(3, '0'), n: 'u' }));
    await followMany(many);
    expect(getChannels().length).toBe(MAX_CHANNELS);
    expect(await followChannel({ p: 'yt', id: CH, n: 'A' })).toBe(false);
  });

  it('bascule une vidéo dans « À regarder plus tard »', async () => {
    expect(await toggleLaterVideo({ id: 'abcdefghijk', t: 'T', c: 'C' })).toBe(true);
    expect(isLaterVideo('abcdefghijk')).toBe(true);
    expect(await toggleLaterVideo({ id: 'abcdefghijk', t: 'T', c: 'C' })).toBe(false);
    expect(getLaterVideos()).toEqual([]);
  });

  it('rien de suivi : flux vide sans appel', async () => {
    expect(await loadFeed()).toEqual({ videos: [], lives: [], names: {}, twitch: false, partial: false });
  });

  it('vidéos plus anciennes : rien sans chaîne YouTube ; serveur non configuré : échec', async () => {
    await followChannel({ p: 'tw', id: 'zerator', n: 'ZeratoR' });
    expect(await loadMoreVideos(0)).toEqual({ videos: [], more: false, partial: false });
    await followChannel({ p: 'yt', id: CH, n: 'Science' });
    await expect(loadMoreVideos(48)).rejects.toThrow();
  });
});

describe('flag youtube-twitch', () => {
  it('coupé par défaut', () => {
    resetFlagsForTests();
    expect(flags().chaines).toBe(false);
  });
});
