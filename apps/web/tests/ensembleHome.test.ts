// Vue « Maintenant » de la page Ensemble (concept A) : ordre des amis, rangée « Tes amis », cartes de soirées et de salons.
import fs from 'node:fs';
import path from 'node:path';
import { beforeAll, describe, expect, it, vi } from 'vitest';

const ev = vi.hoisted(() => ({ join: true }));
const pp = vi.hoisted(() => ({ calls: [] as string[] }));
vi.mock('../src/ui/posters', () => ({ posterPathFor: async (type: string, id: number) => { pp.calls.push(type + ':' + id); return id === 4 ? '/found.jpg' : ''; } }));
vi.mock('../src/data/homeSocial', async (orig) => ({ ...(await orig<Record<string, unknown>>()), hasEveningJoin: () => ev.join }));

let friendsOrder: typeof import('../src/ui/ensembleHome').friendsOrder;
let friendsRowHTML: typeof import('../src/ui/ensembleHome').friendsRowHTML;
let sessionsRowHTML: typeof import('../src/ui/ensembleHome').sessionsRowHTML;
let activityRowHTML: typeof import('../src/ui/ensembleHome').activityRowHTML;
let activityItems: typeof import('../src/ui/ensembleHome').activityItems;
let fillActivityPosters: typeof import('../src/ui/ensembleHome').fillActivityPosters;

beforeAll(async () => {
  const html = fs.readFileSync(path.resolve(__dirname, '../index.html'), 'utf8');
  document.body.innerHTML = html.slice(html.indexOf('<body>') + 6, html.indexOf('</body>')).replace(/<script[\s\S]*?<\/script>/g, '');
  ({ friendsOrder, friendsRowHTML, sessionsRowHTML, activityRowHTML, activityItems, fillActivityPosters } = await import('../src/ui/ensembleHome'));
});

const f = (pid: string, name: string, o: Record<string, unknown> = {}) => ({ pid, handle: { name, full: name + '#1' }, avatarColor: '#3b3750', status: 'online', muted: false, ...o }) as any;
const watching = { type: 'movie', tmdbId: 3, title: 'Arrival', poster: '/a.jpg', pos: 10, duration: 100, paused: false, at: 0 };
const room = (o: Record<string, unknown>) => ({ id: 'r', title: 'T', poster: null, language: 'fr', mediaType: 'movie', host: 'zed', participants: 2, maxParticipants: 8, createdAt: '', ...o }) as any;

describe('ordre des amis', () => {
  it('qui regarde, puis en ligne, absent, occupé, hors ligne ; à égalité par nom ; sourdine écartée', () => {
    const s = { friends: [f('1', 'Zoé', { status: 'offline' }), f('2', 'Bob', { status: 'dnd' }), f('3', 'Al', { status: 'away' }), f('4', 'Max'), f('5', 'Eve'), f('6', 'Lou', { watching }), f('7', 'Mu', { muted: true })], household: [] };
    expect(friendsOrder(s).map((x) => x.handle.name)).toEqual(['Lou', 'Eve', 'Max', 'Al', 'Bob', 'Zoé']);
  });

  it('un ami hors ligne qui « regarde » encore reste classé hors ligne', () => {
    expect(friendsOrder({ friends: [f('1', 'Off', { status: 'offline', watching }), f('2', 'On')], household: [] }).map((x) => x.pid)).toEqual(['2', '1']);
  });
});

describe('rangée « Tes amis »', () => {
  it('sans ami : seulement la tuile « Ajouter un ami », pas de compteur', () => {
    document.body.innerHTML = friendsRowHTML({ friends: [], household: [] });
    expect(document.querySelectorAll('[data-ensh-friend]')).toHaveLength(0);
    expect(document.querySelector('.ensh-add')!.textContent).toContain('Ajouter un ami');
    expect(document.querySelector('.hsn-count')).toBeNull();
  });

  it('plusieurs qui regardent : « 2 regardent »', () => {
    document.body.innerHTML = friendsRowHTML({ friends: [f('1', 'A', { watching }), f('2', 'B', { watching })], household: [] });
    expect(document.querySelector('.hsn-count')!.textContent).toBe('2 en ligne · 2 regardent');
    expect(document.querySelector('[data-ensh-friend="1"]')!.getAttribute('aria-label')).toBe('A · Arrival');
  });
});

describe('rangée « Salons et soirées »', () => {
  // Demain à 20 h 30 : une heure pile s'écrit « 0 h » sans minutes, le test échouait quand la CI tournait à xx:00.
  const tomorrow830 = (() => { const d = new Date(); d.setDate(d.getDate() + 1); d.setHours(20, 30, 0, 0); return d.getTime(); })();
  const evening = { id: 'e1', startsAt: tomorrow830, title: 'Dune <i>2</i>', poster: '/d.jpg', host: 'Léa', going: ['x', 'y'] };

  it('soirée : jour et heure, hôte (avatar si ami), confirmés, « Je viens » ; titre échappé', () => {
    document.body.innerHTML = sessionsRowHTML({ friends: [f('L', 'Léa')], household: [] }, [], [evening]);
    const card = document.querySelector('.is-evening')!;
    expect(card.querySelector('.hsn-badge')!.textContent).toMatch(/\d{1,2}(:| ?h ?)\d{2}/);
    expect(card.textContent).toContain('Soirée de Léa');
    expect(card.textContent).toContain('2 confirmés');
    expect(card.querySelector('.hsn-av')).not.toBeNull();
    expect(card.querySelector('[data-hsr-evening="e1"]')!.textContent).toBe('Je viens');
    expect(card.innerHTML).toContain('Dune &lt;i&gt;2&lt;/i&gt;');
  });

  it('soirée déjà rejointe ou sans hôte : « Tu y vas », titre « Soirée »', () => {
    document.body.innerHTML = sessionsRowHTML({ friends: [], household: [] }, [], [{ id: 'e2', startsAt: Date.now(), joinable: false }]);
    const card = document.querySelector('.is-evening')!;
    expect(card.querySelector('[data-hsr-evening]')).toBeNull();
    expect(card.textContent).toContain('Tu y vas');
    expect(card.textContent).toContain('Soirée proposée');
    expect(card.querySelector('.hsn-art.no-img')).not.toBeNull();
  });

  it('chargement : statut affiché ; la carte de création est toujours là', () => {
    document.body.innerHTML = sessionsRowHTML({ friends: [], household: [] }, [room({ id: 'p' })], [], true);
    expect(document.querySelector('[role="status"]')!.textContent).toBe('Chargement…');
    expect(document.querySelector('.hsn-card')!.textContent).toContain('Salon public');
    expect(document.querySelector('.ensh-create [data-ens-create]')).not.toBeNull();
    const big = Array.from(document.querySelectorAll('.ensh-create .ensh-big'));
    expect(big.map((b) => b.querySelector('.ensh-big-t')!.textContent)).toEqual(['Créer un salon', 'Proposer une soirée']);
    expect(big[1]!.hasAttribute('data-evening-new')).toBe(true);
  });
});

describe('rangée « Activité de tes amis »', () => {
  const act = (id: string, pid: string, kind: string, at: number, media: Record<string, unknown> = { type: 'movie', tmdbId: 1, title: 'Arrival', poster: '/a.jpg' }) =>
    ({ id, pid, handle: { name: pid === 'm' ? 'Mute' : 'Léa', tag: '1', full: 'x' }, avatarColor: '#3b3750', kind, at, media }) as any;

  it('vide : rien ; sourdine écartée ; un seul événement par ami et par titre, le plus récent', () => {
    expect(activityRowHTML([])).toBe('');
    const list = activityItems([act('1', 'l', 'started', 1), act('2', 'l', 'finished', 2), act('3', 'm', 'started', 3)], new Set(['m']));
    expect(list.map((x) => x.id)).toEqual(['2']);
  });

  it('carte sans identifiant TMDB : pas de lien ; titre échappé ; badge selon le type', () => {
    document.body.innerHTML = activityRowHTML([act('1', 'l', 'favorited', Date.now(), { type: 'movie', tmdbId: 0, title: '<b>x</b>' }), act('2', 'l', 'weird', 5, { type: 'tv', tmdbId: 4, title: 'S', season: 2, episode: 3 })]);
    const cards = Array.from(document.querySelectorAll('.ensh-act'));
    expect(cards[0]!.tagName).toBe('DIV');
    expect(cards[0]!.textContent).toContain('Favori');
    expect(cards[0]!.querySelector('b')).toBeNull();
    expect(cards[0]!.querySelector('.hsr-img.no-img')).not.toBeNull();
    expect(cards[1]!.getAttribute('href')).toBe('#/tv/4');
    expect(cards[1]!.querySelector('.ensh-badge')).toBeNull();
  });

  it('affiches manquantes : cherchées une fois par titre, puis la rangée est repeinte avec l’image trouvée', async () => {
    const items = [act('1', 'l', 'started', 2, { type: 'tv', tmdbId: 4, title: 'Spider' }), act('2', 'l', 'finished', 1, { type: 'movie', tmdbId: 5, title: 'Perfect' }), act('3', 'l', 'finished', 0)];
    const repaint = vi.fn();
    await fillActivityPosters(items, repaint);
    expect(pp.calls).toEqual(['tv:4', 'movie:5']);
    expect(repaint).toHaveBeenCalledTimes(1);
    document.body.innerHTML = activityRowHTML(items);
    const imgs = Array.from(document.querySelectorAll('.ensh-act'), (c) => c.querySelector('img')?.getAttribute('src') || '');
    expect(imgs[0]).toContain('/found.jpg');
    expect(imgs[1]).toBe('');
    await fillActivityPosters(items, repaint);
    expect(pp.calls).toHaveLength(2);
    expect(repaint).toHaveBeenCalledTimes(1);
  });
});
