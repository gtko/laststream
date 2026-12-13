// Page Amis en mur de tuiles (variante 3) et « Avec qui ? » (variante 5) : règles de tri, de contenu et de raison, sans DOM.
import { describe, expect, it } from 'vitest';
import { byWall, lastMediaOf, wallSections, wallState, wallTile } from '../src/ui/friendsWallModel';
import { isPickable, launchLabel, whoRow, whoRows } from '../src/ui/withWhoModel';

const f = (pid: string, name: string, o: Record<string, unknown> = {}) => ({ pid, handle: { name, full: name + '#1' }, avatarColor: '#333', status: 'online', muted: false, ...o }) as any;
const watching = { type: 'movie', tmdbId: 3, title: 'Arrival', poster: '/a.jpg', pos: 10, duration: 100, paused: false, at: 0 };
const act = (pid: string, kind: string, at: number, o: Record<string, unknown> = {}) =>
  ({ id: pid + kind + at, pid, handle: { name: pid, full: pid + '#1' }, avatarColor: '#333', kind, media: { type: 'movie', tmdbId: 3, title: 'Arrival', poster: '/p' + at + '.jpg' }, at, ...o }) as any;

describe('mur des amis', () => {
  it('état : hors ligne prime, puis en direct, absent, occupé, en ligne', () => {
    expect(wallState(f('1', 'A', { status: 'offline', watching }))).toBe('offline');
    expect(wallState(f('1', 'A', { status: 'away', watching }))).toBe('live');
    expect(wallState(f('1', 'A', { status: 'away' }))).toBe('away');
    expect(wallState(f('1', 'A', { status: 'dnd' }))).toBe('dnd');
    expect(wallState(f('1', 'A'))).toBe('online');
  });

  it('dernier titre de l’activité : le plus récent de cet ami seulement', () => {
    const a = [act('1', 'started', 5), act('1', 'finished', 9), act('2', 'started', 20)];
    expect(lastMediaOf('1', a)!.poster).toBe('/p9.jpg');
    expect(lastMediaOf('3', a)).toBeNull();
  });

  it('tuile : titre en cours, sinon dernier titre, rien si activité masquée ou sans affiche', () => {
    expect(wallTile(f('1', 'A', { watching }), [])).toMatchObject({ state: 'live', poster: '/a.jpg', mediaTitle: 'Arrival' });
    expect(wallTile(f('1', 'A', { watching: { ...watching, poster: '' } }), []).poster).toBeNull();
    expect(wallTile(f('1', 'A'), [act('1', 'started', 1)])).toMatchObject({ poster: '/p1.jpg', mediaTitle: 'Arrival' });
    expect(wallTile(f('1', 'A', { hideActivity: true }), [act('1', 'started', 1)])).toMatchObject({ poster: null, mediaTitle: '' });
    expect(wallTile(f('1', 'A'), [act('1', 'started', 1, { media: { type: 'movie', tmdbId: 1, title: 'X' } })]).poster).toBeNull();
  });

  it('ordre : état, favoris, nom ; hors ligne vu récemment d’abord ; foyer à part trié par nom', () => {
    const s = {
      friends: [f('1', 'Zoé', { status: 'offline', lastSeen: 1 }), f('2', 'Yan', { status: 'offline', lastSeen: 9 }), f('3', 'Bob'), f('4', 'Al'), f('5', 'Max', { favorite: true }), f('6', 'Lou', { watching }), f('7', 'Kim', { status: 'offline' }), f('8', 'Ana', { status: 'offline' })],
      household: [f('h2', 'Papa'), f('h1', 'maman', { nickname: 'Maman' })],
    };
    const w = wallSections(s);
    expect(w.here.map((t) => t.friend.handle.name)).toEqual(['Lou', 'Max', 'Al', 'Bob']);
    expect(w.away.map((t) => t.friend.handle.name)).toEqual(['Yan', 'Zoé', 'Ana', 'Kim']);
    expect(w.household.map((p) => p.pid)).toEqual(['h1', 'h2']);
    expect(byWall(wallTile(f('1', 'A'), []), wallTile(f('2', 'A'), []))).toBe(0);
  });
});

describe('« Avec qui ? »', () => {
  const media = { type: 'movie', tmdbId: 3 };
  const none = new Map<string, string>();

  it('raisons : salon, le regarde, adoré, déjà vu, commencé, dans sa liste, en ligne, hors ligne', () => {
    expect(whoRow(f('1', 'A'), [], media, new Map([['1', 'r1']]))).toMatchObject({ reason: 'room', roomId: 'r1' });
    expect(whoRow(f('1', 'A', { watching }), [], media, none).reason).toBe('watching');
    expect(whoRow(f('1', 'A', { status: 'offline', watching }), [], media, none).reason).toBe('offline');
    expect(whoRow(f('1', 'A'), [act('1', 'rated', 1, { rating: 4.5 }), act('1', 'rated', 2, { rating: 3 })], media, none)).toMatchObject({ reason: 'loved', rating: 4.5 });
    expect(whoRow(f('1', 'A'), [act('1', 'rated', 1, { rating: 2 })], media, none)).toMatchObject({ reason: 'seen', rating: 2 });
    expect(whoRow(f('1', 'A'), [act('1', 'finished', 1), act('1', 'started', 0)], media, none)).toEqual({ friend: expect.anything(), reason: 'seen' });
    expect(whoRow(f('1', 'A'), [act('1', 'started', 1), act('1', 'listed', 0)], media, none).reason).toBe('started');
    expect(whoRow(f('1', 'A'), [act('1', 'favorited', 1)], media, none).reason).toBe('listed');
    expect(whoRow(f('1', 'A'), [act('2', 'started', 1), act('1', 'started', 1, { media: { type: 'tv', tmdbId: 3, title: 'S' } })], media, none).reason).toBe('online');
    expect(whoRow(f('1', 'A', { hideActivity: true }), [act('1', 'started', 1)], media, none).reason).toBe('online');
    expect(whoRow(f('1', 'A', { status: 'offline' }), [], media, none).reason).toBe('offline');
  });

  it('classement : raison, présents d’abord, nom ; sourdine écartée ; plafond', () => {
    const friends = [f('1', 'Zed', { status: 'offline' }), f('2', 'Bea'), f('3', 'Al', { status: 'offline' }), f('4', 'Mu', { muted: true }), f('5', 'Cy', { watching })];
    const rows = whoRows(friends, [act('3', 'listed', 1)], media, none);
    expect(rows.map((r) => r.friend.handle.name)).toEqual(['Cy', 'Al', 'Bea', 'Zed']);
    expect(rows.map(isPickable)).toEqual([false, true, true, true]);
    expect(whoRows(friends, [], media, none, 2)).toHaveLength(2);
  });

  it('libellé du bouton selon le nombre d’amis cochés', () => {
    const t = (s: string, p: Record<string, string | number> = {}) => s.replace(/\{(\w+)\}/g, (_, k) => String(p[k]));
    expect(launchLabel([], t)).toBe('Ouvrir un salon pour ce titre');
    expect(launchLabel(['Léa'], t)).toBe('Lancer avec Léa');
    expect(launchLabel(['Léa', 'Tom'], t)).toBe('Lancer avec Léa et Tom');
    expect(launchLabel(['Léa', 'Tom', 'A', 'B'], t)).toBe('Lancer avec Léa, Tom et 2 autres');
  });
});
