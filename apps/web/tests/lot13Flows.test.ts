// Migration .ts de ui/, lot 13 : parcours des modules migrés (services de streaming, calendrier des suivis,
// calques de l'administration, commandes du lecteur natif de la TV en direct).
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

const lt = vi.hoisted(() => ({ tmdb: vi.fn(), postLt: vi.fn() }));
vi.mock('../src/data/lt', async (orig) => ({ ...(await orig<typeof import('../src/data/lt')>()), tmdb: lt.tmdb, postLt: lt.postLt }));
vi.mock('../src/ui/seasons', async (orig) => ({ ...(await orig<typeof import('../src/ui/seasons')>()), canonical: vi.fn(async () => null) }));
vi.mock('../src/data/showsApi', async (orig) => ({ ...(await orig<typeof import('../src/data/showsApi')>()), loadGuide: vi.fn(async () => { throw new Error('pas de guide'); }) }));

const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
const SOON = day(2);

function tmdbAnswer(p: string): unknown {
  if (p.startsWith('watch/providers/')) return { results: [{ provider_id: 8, provider_name: 'Netflix', logo_path: '/n.png', display_priority: 1 }, { provider_id: 9, provider_name: 'Netflix Kids' }] };
  if (p.startsWith('discover/')) return { results: [{ id: 1, title: 'Film', name: 'Série', poster_path: '/p.jpg', release_date: '2020-01-01', first_air_date: '2020-01-01' }] };
  if (p === 'tv/10') {
    return {
      name: 'Série', poster_path: '/s.jpg', backdrop_path: '/b.jpg',
      seasons: [{ season_number: 0 }, { season_number: 2, air_date: '2026-06-01' }, { season_number: 1, air_date: '2026-01-01' }],
      next_episode_to_air: { air_date: SOON, season_number: 2, episode_number: 3, name: 'Le retour' },
    };
  }
  if (p === 'tv/10/season/2') return { episodes: [{ air_date: SOON, episode_number: 3, name: 'Le retour' }, { air_date: day(3), episode_number: 4, name: 'La suite' }, { episode_number: 5 }] };
  if (p === 'tv/10/season/1') throw new Error('saison absente');
  if (p === 'movie/20') return { title: 'Film suivi', poster_path: '/m.jpg', release_date: SOON, release_dates: { results: [] } };
  if (p === 'person/30/combined_credits') {
    return {
      cast: [{ id: 5, media_type: 'movie', title: 'Avec elle', poster_path: '/a.jpg', release_date: SOON }, { id: 5, media_type: 'movie', title: 'Avec elle', poster_path: '/a.jpg', release_date: SOON }],
      crew: [{ id: 6, media_type: 'tv', name: 'Sans affiche', release_date: SOON }, { id: 7, media_type: 'person', poster_path: '/x.jpg', release_date: SOON }],
    };
  }
  throw new Error('inconnu : ' + p);
}

beforeAll(() => {
  const html = fs.readFileSync(path.resolve(__dirname, '../index.html'), 'utf8');
  document.body.innerHTML = html.slice(html.indexOf('<body>') + 6, html.indexOf('</body>')).replace(/<script[\s\S]*?<\/script>/g, '');
  window.scrollTo = () => undefined;
  Element.prototype.scrollIntoView = () => undefined;
  lt.tmdb.mockImplementation(async (p: string) => tmdbAnswer(p));
  lt.postLt.mockRejectedValue(Object.assign(new Error('absente'), { status: 404 }));
  vi.stubGlobal('IntersectionObserver', undefined);
});

afterEach(() => { vi.unstubAllGlobals(); vi.stubGlobal('IntersectionObserver', undefined); });

describe('services de streaming', () => {
  it('page des services puis page d’un service : rangées chargées, service inconnu signalé', async () => {
    delete (window as { IntersectionObserver?: unknown }).IntersectionObserver;
    const { state } = await import('../src/ui/state.js');
    const svc = await import('../src/ui/services');
    const detail = document.getElementById('detail')!;
    await svc.showServices();
    expect(detail.querySelectorAll('[data-service]').length).toBe(1);
    expect(detail.textContent).toContain('Services de streaming');
    await svc.showService('inconnu');
    expect(detail.textContent).toContain('Service introuvable.');
    await svc.showService('netflix');
    expect(state.svc?.sv.ids).toEqual([8, 9]);
    await vi.waitFor(() => expect(detail.querySelectorAll('.svc-row .row').length).toBeGreaterThan(0));
    await vi.waitFor(() => expect(detail.querySelector('.svc-row [data-key], .svc-row .card, .svc-row a, .svc-row button')).not.toBeNull());
    svc.buildSvcRows(state.svc!.sv, 'tv', state.token);
    expect(detail.querySelectorAll('.svc-row').length).toBeGreaterThan(3);
  });

  it('rangées chargées à l’approche (IntersectionObserver), rangée en échec signalée', async () => {
    class FakeIO {
      cb: (e: { isIntersecting: boolean; target: Element }[]) => void;
      constructor(cb: (e: { isIntersecting: boolean; target: Element }[]) => void) { this.cb = cb; }
      observe(el: Element) { this.cb([{ isIntersecting: true, target: el }]); }
      unobserve() {}
      disconnect() {}
    }
    vi.stubGlobal('IntersectionObserver', FakeIO);
    lt.tmdb.mockImplementation(async (p: string) => { if (p === 'discover/tv') throw new Error('hors ligne'); return tmdbAnswer(p); });
    const { state } = await import('../src/ui/state.js');
    const svc = await import('../src/ui/services');
    await svc.showService('netflix');
    svc.buildSvcRows(state.svc!.sv, 'tv', state.token);
    expect(state.svcIO).toBeInstanceOf(FakeIO);
    await vi.waitFor(() => expect(document.getElementById('detail')!.textContent).toContain('Cette rangée n’a pas pu être chargée.'));
    lt.tmdb.mockImplementation(async (p: string) => tmdbAnswer(p));
  });

  it('la rangée d’accueil s’affiche dans #svc-slot quand l’accueil est prêt', async () => {
    const { state } = await import('../src/ui/state.js');
    const svc = await import('../src/ui/services');
    const slot = document.createElement('div');
    slot.id = 'svc-slot';
    document.body.append(slot);
    state.status = 'ready';
    await svc.renderServices();
    expect(slot.querySelector('#services')).not.toBeNull();
    slot.remove();
  });
});

describe('calendrier des suivis', () => {
  it('série sans guide canonique, film et personne : événements de la période, sans doublon', async () => {
    const { setUserStore, LocalUserStore } = await import('../src/data/userStore');
    const store = new LocalUserStore();
    setUserStore(store);
    vi.spyOn(store, 'getFollows').mockReturnValue([
      { type: 'tv', id: 10, title: 'Série', poster: '/s.jpg', addedAt: 1 },
      { type: 'movie', id: 20, title: 'Film suivi', poster: '/m.jpg', addedAt: 1 },
      { type: 'person', id: 30, title: 'Actrice', poster: '/x.jpg', addedAt: 1 },
      { type: 'tv', id: 10, title: 'Série', poster: '/s.jpg', addedAt: 2 },
    ]);
    const cal = await import('../src/ui/calendar');
    const evs = await cal.loadEvents('2000-01-01', '2100-01-01');
    const labels = evs.map((e) => e.kind + ':' + e.label);
    expect(labels).toContain('episode:S2 É3');
    expect(labels).toContain('episode:S2 É4');
    expect(labels.filter((l) => l === 'episode:S2 É3').length).toBe(1);
    expect(evs.some((e) => e.kind === 'person' && e.title === 'Avec elle')).toBe(true);
    expect(evs.filter((e) => e.kind === 'person').length).toBe(1);

    vi.stubGlobal('IntersectionObserver', class { observe() {} unobserve() {} disconnect() {} });
    const slot = document.createElement('div');
    slot.id = 'follow-slot';
    document.body.append(slot);
    await cal.renderFollowRow();
    expect(slot.textContent).toContain('Cette semaine dans tes suivis');
    slot.remove();
  });
});

describe('calques de l’administration', () => {
  it('Tab reste dans le calque ; le mot de passe saisi est rendu puis effacé du champ', async () => {
    const { openLayer, passwordDialog, closeAllLayers } = await import('../src/ui/admin-dialog');
    const layer = openLayer({ title: 'Test', html: '<button type="button" id="a">A</button><button type="button" id="b">B</button>' });
    const items = [...layer.el.querySelectorAll<HTMLElement>('.adm-sheet button')];
    const first = items[0]!;
    const last = items[items.length - 1]!;
    last.focus();
    last.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true }));
    expect(document.activeElement).toBe(first);
    first.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true }));
    expect(document.activeElement).toBe(last);
    closeAllLayers();

    const p = passwordDialog({ error: 'Mot de passe incorrect' });
    const form = document.querySelector<HTMLFormElement>('[data-adm-reauth]')!;
    expect(form.textContent).toContain('Mot de passe incorrect');
    form.dispatchEvent(new Event('submit', { cancelable: true }));
    const pwd = form.querySelector<HTMLInputElement>('input[name="password"]')!;
    pwd.value = 'secret';
    form.dispatchEvent(new Event('submit', { cancelable: true }));
    expect(pwd.value).toBe('');
    await expect(p).resolves.toBe('secret');
  });
});

describe('TV en direct : lecteur natif', () => {
  it('ouvre le plugin, suit ses pistes et envoie pause, piste audio et sous-titres', async () => {
    const listeners = new Map<string, (d: unknown) => void>();
    const plugin = {
      open: vi.fn(async () => undefined), play: vi.fn(async () => undefined), pause: vi.fn(async () => undefined),
      setAudioTrack: vi.fn(async () => undefined), setSubtitleTrack: vi.fn(async () => undefined), close: vi.fn(async () => undefined),
      addListener: vi.fn(async (ev: string, fn: (d: unknown) => void) => { listeners.set(ev, fn); return { remove: () => listeners.delete(ev) }; }),
    };
    vi.stubGlobal('Capacitor', { isNativePlatform: () => true, Plugins: { LaststreamPlayer: plugin } });
    const tv = await import('../src/ui/tvExternal');
    expect(tv.externalKind()).toBe('native');
    const onClosed = vi.fn();
    await expect(tv.startExternal('native', 'https://x/tv.m3u8', { title: 'TF1', container: null, onClosed })).resolves.toBe(true);
    listeners.get('tracks')!({ audio: [{ id: 1, label: 'Français', lang: 'fr', selected: true }], subs: [{ id: 2, label: 'Anglais', lang: 'en', selected: false }] });
    listeners.get('progress')!({ position: 12 });
    const c = tv.externalControls()!;
    expect(c.kind).toBe('native');
    expect(c.audio().length).toBeGreaterThan(0);
    expect(c.subs().length).toBeGreaterThan(1);
    c.togglePause();
    expect(plugin.pause).toHaveBeenCalled();
    c.setAudio('1');
    c.setSub('2');
    expect(plugin.setAudioTrack).toHaveBeenCalledWith({ id: 1 });
    expect(plugin.setSubtitleTrack).toHaveBeenCalledWith({ id: 2 });
    expect(tv.externalSample()).toEqual({ time: 12, hasVideo: true, paused: true });
    listeners.get('closed')!(null);
    expect(onClosed).toHaveBeenCalled();
    expect(tv.externalControls()).toBeNull();
  });
});
