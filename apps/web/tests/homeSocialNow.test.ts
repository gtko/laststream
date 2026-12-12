// Rangée « Avec tes amis, maintenant » de l'accueil : modèle (salons, amis qui regardent, en ligne), HTML échappé, montage
// dans #social-now, « Rejoindre » qui demande une watch party, salons non répétés dans « Ensemble, ce soir ».
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { auth } from '../src/data/auth';
import { namesList, nowHTML, nowModel, roomHost } from '../src/ui/homeSocialNow';

const h = vi.hoisted(() => ({ st: { friends: [] as any[], household: [] as any[], activity: [], listDetails: {}, badge: 0 } as any, join: vi.fn() }));
vi.mock('../src/data/socialStore', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  getState: () => h.st,
  subscribe: () => () => undefined,
  requestJoin: h.join,
}));
const api = vi.hoisted(() => ({ listParties: vi.fn(), homeWatching: vi.fn(), homeRecommendations: vi.fn() }));
vi.mock('../src/data/socialApi', async (importOriginal) => ({ ...(await importOriginal<Record<string, unknown>>()), listParties: api.listParties }));
vi.mock('../src/data/socialV3Api', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()), homeWatching: api.homeWatching, homeRecommendations: api.homeRecommendations,
}));

const ADULT = { id: 'p1', name: 'Greg', avatarColor: '', isKid: false, kidMaxAge: null as number | null, hasPin: false, allowedCatalogs: [], createdAt: '2026-01-01T00:00:00Z' };
const watch = (title: string, extra = {}) => ({ type: 'series', tmdbId: 42, title, season: 1, episode: 4, poster: '/p.jpg', pos: 600, duration: 3000, paused: false, at: Date.now(), ...extra });
const LEA = { pid: 'f1', handle: { name: 'Léa', full: 'Léa#1' }, avatarColor: '#ff5a36', muted: false, status: 'online', watching: watch('Station <b>Boréale</b>') };
const NOE = { pid: 'f2', handle: { name: 'Noé', full: 'Noé#2' }, avatarColor: '#6d4aff', muted: false, status: 'online', watching: watch('Néon', { type: 'movie', tmdbId: 7 }) };
const INES = { pid: 'f3', handle: { name: 'Inès', full: 'Inès#3' }, avatarColor: '#3b82f6', muted: false, status: 'online' };
const SAM = { pid: 'f4', handle: { name: 'Sam', full: 'Sam#4' }, avatarColor: '#3b82f6', muted: false, status: 'away' };
const OFF = { pid: 'f5', handle: { name: 'Tom', full: 'Tom#5' }, avatarColor: '#3b82f6', muted: false, status: 'offline' };
const MUTED = { pid: 'f6', handle: { name: 'Zoé', full: 'Zoé#6' }, avatarColor: '#3b82f6', muted: true, status: 'online', watching: watch('Bruit') };
const ROOM = { id: 'r1', title: 'Néon', poster: null, host: 'Noé', participants: 2, maxParticipants: 3 };
const flush = async () => { for (let i = 0; i < 10; i++) await Promise.resolve(); await new Promise((r) => setTimeout(r, 0)); };

describe('modèle de la rangée', () => {
  it('salons d\'abord, l\'hôte n\'est pas répété en « regarde », hors ligne et sourdine écartés', () => {
    const m = nowModel({ friends: [LEA, NOE, INES, SAM, OFF, MUTED] as any, household: [] }, [ROOM]);
    expect(m.rooms.map((r) => r.id)).toEqual(['r1']);
    expect(m.watching.map((f) => f.pid)).toEqual(['f1']);
    expect(m.online.map((f) => f.pid)).toEqual(['f3', 'f4']);
    expect(m.watchers).toBe(2);
    expect(roomHost(ROOM, [LEA, NOE] as any)?.pid).toBe('f2');
    expect(roomHost({ ...ROOM, host: '' }, [LEA] as any)).toBeUndefined();
  });

  it('noms des amis en ligne', () => {
    const f = (name: string) => ({ handle: { name } }) as any;
    expect(namesList([])).toBe('');
    expect(namesList([f('Inès')])).toBe('Inès');
    expect(namesList([f('Inès'), f('Sam'), f('Malo')])).toBe('Inès, Sam et Malo');
    expect(namesList([f('A'), f('B'), f('C'), f('D'), f('E')])).toBe('A, B et 3 autres');
  });
});

describe('HTML de la rangée', () => {
  it('rien à montrer : chaîne vide', () => {
    expect(nowHTML({ friends: [OFF] as any, household: [] }, [])).toBe('');
  });

  it('cartes salon, regarde (texte échappé, Rejoindre + Regarder seul) et en ligne', () => {
    document.body.innerHTML = nowHTML({ friends: [LEA, NOE, INES, SAM] as any, household: [] }, [ROOM]);
    expect(document.querySelector('.hsn-count')!.textContent).toBe('2 regardent · 2 en ligne');
    const cards = Array.from(document.querySelectorAll<HTMLElement>('.hsn-card'));
    const [room, lea, online] = cards as [HTMLElement, HTMLElement, HTMLElement];
    expect(cards).toHaveLength(3);
    expect(room.classList.contains('is-room')).toBe(true);
    expect(room.querySelector<HTMLAnchorElement>('a[href="#/party/r1"]')).not.toBeNull();
    expect(room.textContent).toContain('1 place');
    expect(lea.querySelector('b')!.textContent).toBe('Léa');
    expect(lea.textContent).toContain('Station <b>Boréale</b> · S01E04');
    expect(lea.querySelector('[data-hsn-join="f1"]')!.textContent).toBe('Rejoindre Léa');
    expect(lea.querySelector<HTMLAnchorElement>('a[href="#/tv/42"]')!.textContent).toBe('Regarder seul');
    expect(lea.querySelector<HTMLElement>('.hsn-bar i')!.style.width).toBe('20%');
    expect(online.textContent).toContain('Inès et Sam sont en ligne');
    expect(online.textContent).toContain('Libres pour regarder avec toi');
    expect(online.querySelector('[data-evening-new]')).not.toBeNull();
  });

  it('un seul ami en ligne, personne ne regarde', () => {
    document.body.innerHTML = nowHTML({ friends: [INES] as any, household: [] }, []);
    expect(document.querySelector('.hsn-count')!.textContent).toBe('1 en ligne');
    expect(document.querySelector('.hsn-online')!.textContent).toContain('Inès est en ligne');
    expect(document.querySelector('.hsn-online')!.textContent).toContain('Personne ne regarde encore');
  });

  it('en pause, sans affiche ni fiche valide', () => {
    const f = { ...LEA, watching: watch('X', { paused: true, poster: 'javascript:1', tmdbId: 0 }) };
    document.body.innerHTML = nowHTML({ friends: [f] as any, household: [] }, []);
    expect(document.querySelector('.hsn-badge')!.textContent).toBe('En pause');
    expect(document.querySelector('.hsn-art.no-img img')).toBeNull();
    expect(document.querySelector('.hsn-card a')).toBeNull();
    expect(document.querySelector('.hsn-count')!.textContent).toBe('1 regarde');
  });
});

describe('montage sur l\'accueil', () => {
  beforeAll(async () => { // dom.js lit des éléments de la page au chargement
    const html = fs.readFileSync(path.resolve(__dirname, '../index.html'), 'utf8');
    document.body.innerHTML = html.slice(html.indexOf('<body>') + 6, html.indexOf('</body>')).replace(/<script[\s\S]*?<\/script>/g, '');
    await import('../src/ui/homeSocialRows');
  });
  beforeEach(() => {
    auth.status = 'ready';
    auth.profile = ADULT as unknown as typeof auth.profile;
    h.st.friends = [LEA, NOE, INES];
    h.join.mockReset().mockResolvedValue(undefined);
    api.listParties.mockReset().mockResolvedValue({ rooms: [{ ...ROOM, language: 'fr', mediaType: 'movie', createdAt: '2026-10-27T10:00:00Z' }], nextCursor: null });
    api.homeWatching.mockReset().mockResolvedValue({ items: [] });
    api.homeRecommendations.mockReset().mockResolvedValue({ items: [] });
  });
  afterEach(() => { auth.status = 'local'; auth.profile = null as unknown as typeof auth.profile; document.body.innerHTML = ''; });

  it('écrit la rangée après « Reprendre », salons absents d\'« Ensemble, ce soir », Rejoindre demande la watch party', async () => {
    const { homeSocialNowSlotHTML, homeSocialSlotHTML, mountHomeSocial } = await import('../src/ui/homeSocialSlot');
    document.body.innerHTML = '<main>' + homeSocialNowSlotHTML() + homeSocialSlotHTML() + '</main>';
    mountHomeSocial();
    await vi.waitFor(() => expect(document.querySelector('#social-now a[href="#/party/r1"]')).not.toBeNull());
    expect(document.querySelector('#social-slot a[href="#/party/r1"]')).toBeNull();
    document.querySelector<HTMLElement>('[data-hsn-join="f1"]')!.click();
    await flush();
    expect(h.join).toHaveBeenCalledWith('f1');
  });

  it('demande refusée : message, sans erreur', async () => {
    h.join.mockRejectedValue(new Error('403'));
    const { homeSocialNowSlotHTML, mountHomeSocial } = await import('../src/ui/homeSocialSlot');
    document.body.innerHTML = '<main>' + homeSocialNowSlotHTML() + '</main>';
    mountHomeSocial();
    await vi.waitFor(() => expect(document.querySelector('[data-hsn-join="f1"]')).not.toBeNull());
    document.querySelector<HTMLElement>('[data-hsn-join="f1"]')!.click();
    await flush();
    expect(h.join).toHaveBeenCalledWith('f1');
  });

  it('profil enfant : pas d\'emplacement', async () => {
    auth.profile = { ...ADULT, isKid: true, kidMaxAge: 10 } as unknown as typeof auth.profile;
    const { homeSocialNowSlotHTML } = await import('../src/ui/homeSocialSlot');
    expect(homeSocialNowSlotHTML()).toBe('');
  });
});
