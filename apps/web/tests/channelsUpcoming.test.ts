import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
vi.mock('../src/ui/dom.js', () => ({ detailEl: document.body, toast: vi.fn(), toastError: vi.fn() }));
import { followChannel, loadUpcoming, resetChannelsForTests, type UpcomingItem } from '../src/data/channels';
import { reloadSettings, SETTINGS_STORAGE_KEY } from '../src/data/config';
import { upcomingCardHTML, upcomingGridHTML, upcomingRowHTML, whenLabel, withoutUpcoming } from '../src/ui/channels/upcoming';

const CH = 'UCsXVk37bltHxD1rDPwtNM8Q';
// Mercredi 9 décembre 2026, 18:00 heure locale.
const NOW = new Date(2026, 11, 9, 18, 0).getTime();
const at = (d: number, h: number, m = 0) => new Date(2026, 11, 9 + d, h, m).toISOString();

const yt: UpcomingItem = { platform: 'yt', id: 'upcomingAAA', channelId: CH, channel: 'Skyrock', title: 'Planète Rap <live>', start: at(0, 21), category: '', thumb: 'https://i.ytimg.com/vi/upcomingAAA/mqdefault.jpg', premiere: false };
const tw: UpcomingItem = { platform: 'tw', id: 'seg1', channelId: 'zerator', channel: 'ZeratoR', title: '', start: at(1, 19, 30), category: 'Minecraft', thumb: '', premiere: false };

describe('whenLabel', () => {
  it('dit quand ça commence', () => {
    expect(whenLabel(at(0, 18, 25), NOW)).toBe('Dans 25 min');
    expect(whenLabel(at(0, 21), NOW)).toBe('Aujourd’hui · 21:00');
    expect(whenLabel(at(1, 19, 30), NOW)).toBe('Demain · 19:30');
    expect(whenLabel(at(3, 20), NOW)).toMatch(/sam\.? 12 déc\.? · 20:00/);
    expect(whenLabel(at(0, 17, 55), NOW)).toBe('D’un instant à l’autre');
    expect(whenLabel('n importe quoi', NOW)).toBe('');
  });
});

describe('cartes', () => {
  it('YouTube : miniature, heure, lien vers la vidéo, texte échappé', () => {
    const html = upcomingCardHTML(yt, NOW);
    expect(html).toContain('href="#/video/yt/upcomingAAA"');
    expect(html).toContain('mqdefault.jpg');
    expect(html).toContain('Aujourd’hui · 21:00');
    expect(html).toContain('>Live<');
    expect(html).toContain('Planète Rap &lt;live&gt;');
    expect(upcomingCardHTML({ ...yt, premiere: true }, NOW)).toContain('>Première<');
  });
  it('Twitch : pastille de la chaîne, lien vers la chaîne, catégorie', () => {
    const html = upcomingCardHTML(tw, NOW);
    expect(html).toContain('href="#/live/tw/zerator"');
    expect(html).toContain('ch-up-ava');
    expect(html).toContain('ZeratoR · Minecraft');
  });
  it('rangée et grille vides sans diffusion', () => {
    expect(upcomingRowHTML(null)).toBe('');
    expect(upcomingGridHTML([])).toBe('');
    expect(upcomingRowHTML([yt, tw], NOW)).toContain('Prochaines diffusions');
    expect(upcomingGridHTML([yt], NOW)).toContain('st-grid');
  });
  it('retire des nouvelles vidéos celles qui ne sont pas encore diffusées', () => {
    const videos = [{ id: 'upcomingAAA' }, { id: 'zzzzzzzzzzz' }];
    expect(withoutUpcoming(videos, [yt, tw])).toEqual([{ id: 'zzzzzzzzzzz' }]);
    expect(withoutUpcoming(videos, null)).toBe(videos);
  });
});

describe('loadUpcoming', () => {
  beforeEach(() => {
    localStorage.clear();
    resetChannelsForTests();
    localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify({ base: 'http://localhost:7000', config: 'abc' }));
    reloadSettings();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    resetChannelsForTests();
  });

  it('rien de suivi : liste vide sans appel', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    expect(await loadUpcoming()).toEqual([]);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('demande les chaînes suivies et garde la réponse quelques minutes', async () => {
    await followChannel({ p: 'yt', id: CH, n: 'Skyrock' });
    await followChannel({ p: 'tw', id: 'zerator', n: 'ZeratoR' });
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ items: [yt, tw], twitch: true }), { status: 200, headers: { 'content-type': 'application/json' } }));
    vi.stubGlobal('fetch', fetchMock);
    expect(await loadUpcoming()).toEqual([yt, tw]);
    expect(await loadUpcoming()).toEqual([yt, tw]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String((fetchMock.mock.calls[0] as unknown[])[0])).toContain(`lt/channels/upcoming?yt=${CH}&tw=zerator`);
  });

  it('réponse illisible : liste vide ; panne : rejette puis réessaie', async () => {
    await followChannel({ p: 'yt', id: CH, n: 'Skyrock' });
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } })));
    expect(await loadUpcoming()).toEqual([]);
    resetChannelsForTests();
    await followChannel({ p: 'yt', id: CH, n: 'Skyrock' });
    vi.stubGlobal('fetch', vi.fn(async () => new Response('oops', { status: 500 })));
    await expect(loadUpcoming()).rejects.toBeTruthy();
  });
});

describe('espace Streaming', () => {
  beforeEach(() => {
    localStorage.clear();
    resetChannelsForTests();
    localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify({ base: 'http://localhost:7000', config: 'abc' }));
    reloadSettings();
    document.body.innerHTML = '';
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    resetChannelsForTests();
  });

  it('« Pour toi » montre les prochaines diffusions et les sort des nouvelles vidéos', async () => {
    await followChannel({ p: 'yt', id: CH, n: 'Skyrock' });
    const video = (id: string) => ({ platform: 'yt', id, title: 'V ' + id, channelId: CH, channel: 'Skyrock', published: new Date().toISOString(), thumb: '', views: 0 });
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      const body = String(url).includes('channels/upcoming')
        ? { items: [{ ...yt, start: new Date(Date.now() + 3 * 3600e3).toISOString() }], twitch: false }
        : String(url).includes('channels/feed') ? { videos: [video('upcomingAAA'), video('zzzzzzzzzzz')], lives: [], names: {}, twitch: false, partial: false } : {};
      return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
    }));
    const { showStreaming } = await import('../src/ui/channels/streaming.js');
    const stop = showStreaming('pour-toi', () => []);
    await vi.waitFor(() => expect(document.body.querySelector('#st-up-h')).not.toBeNull());
    await vi.waitFor(() => expect(document.body.querySelector('#st-new-h')).not.toBeNull());
    expect(document.body.querySelectorAll('[data-ch-video="upcomingAAA"]')).toHaveLength(0);
    expect(document.body.querySelectorAll('[data-ch-video="zzzzzzzzzzz"]')).toHaveLength(1);
    stop();
    const stopLive = showStreaming('live', () => []);
    await vi.waitFor(() => expect(document.body.querySelector('.st-grid #st-up-h, #st-up-h')).not.toBeNull());
    stopLive();
  });
});
