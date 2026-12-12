// Page Ensemble (LAST-197) : vue « Maintenant » en rangées (concept A), salons publics et colonne latérale.
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { reloadSettings, SETTINGS_STORAGE_KEY } from '../src/data/config';

const tick = (ms = 40) => new Promise((r) => setTimeout(r, ms));
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
interface Call { method: string; path: string }
const calls: Call[] = [];
let routes: (c: Call) => Response | Promise<Response> | undefined = () => undefined;
const detail = () => document.getElementById('detail')!;
const $ = <T extends Element = HTMLElement>(sel: string) => detail().querySelector(sel) as T;
const $$ = (sel: string) => Array.from(detail().querySelectorAll<HTMLElement>(sel));

let showEnsemble: (tab?: string) => void;
let getState: () => any;
let setMyAvatar: (a: string | null) => void;
let registerSocialHook: typeof import('../src/ui/socialHooks').registerSocialHook;

const room = (o: Record<string, unknown>) => ({ id: 'r', title: 'T', poster: null, language: 'fr', mediaType: 'movie', host: 'zed', participants: 2, maxParticipants: 8, createdAt: new Date().toISOString(), ...o });
const friend = (pid: string, name: string, o: Record<string, unknown> = {}) => ({
  pid, handle: { name, tag: '1234', full: name + '#1234' }, avatarColor: '#3b3750', status: 'online', household: false, favorite: false, muted: false, ...o,
});
const watching = (o: Record<string, unknown> = {}) => ({ type: 'series', tmdbId: 1, title: 'Severance', season: 2, episode: 4, paused: true, pos: 4000, duration: 3000 * 2, ...o });

beforeAll(async () => {
  localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify({ base: 'http://localhost:7000', config: 'x' }));
  reloadSettings();
  const html = fs.readFileSync(path.resolve(__dirname, '../index.html'), 'utf8');
  document.body.innerHTML = html.slice(html.indexOf('<body>') + 6, html.indexOf('</body>')).replace(/<script[\s\S]*?<\/script>/g, '');
  window.scrollTo = () => undefined;
  const { auth } = await import('../src/data/auth');
  auth.status = 'ready';
  auth.profile = { id: 'p1', name: 'Greg', isKid: false } as any;
  ({ showEnsemble } = await import('../src/ui/ensemble'));
  ({ getState, setMyAvatar } = await import('../src/data/socialStore'));
  ({ registerSocialHook } = await import('../src/ui/socialHooks'));
});

beforeEach(() => {
  calls.length = 0;
  routes = () => undefined;
  const st = getState();
  st.friends = [];
  st.household = [];
  st.activity = [];
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    const u = new URL(String(url));
    const c: Call = { method: init?.method ?? 'GET', path: u.pathname + u.search };
    calls.push(c);
    return (await routes(c)) ?? json({ error: 'not_found' }, 404);
  }));
});

afterEach(() => {
  vi.unstubAllGlobals();
});

const open = async (tab: string, rooms: unknown[], friends: unknown[] = []) => {
  getState().friends = friends;
  routes = (c) => (c.path.startsWith('/party?') ? json({ rooms, nextCursor: null }) : undefined);
  detail().innerHTML = '';
  showEnsemble(tab);
  await tick(60);
};

describe('Maintenant (concept A) : rangées « Tes amis » et « Salons et soirées »', () => {
  it('« Tes amis » : qui regarde d’abord, statut ou titre, sourdine écartée, tuile Ajouter un ami', async () => {
    await open('maintenant', [], [
      friend('F1', 'Tom', { status: 'away' }), friend('F2', 'Sam', { watching: watching({ title: 'Shōgun' }) }),
      friend('F3', 'Ines', { status: 'offline' }), friend('F4', 'Mute', { muted: true }), friend('H1', 'Léo', { household: true }),
    ]);
    const tiles = $$('[data-ensh-friend]');
    expect(tiles.map((t) => t.dataset.enshFriend)).toEqual(['F2', 'H1', 'F1', 'F3']);
    expect(tiles[0]!.classList.contains('is-live')).toBe(true);
    expect(tiles[0]!.textContent).toContain('Shōgun');
    expect(tiles[2]!.textContent).toContain('Absent');
    expect($('#ensh-h-friends').parentElement!.textContent).toContain('3 en ligne · 1 regarde');
    expect($('.ensh-add').getAttribute('href')).toBe('#/friends');
    expect($('.ens-hero [data-ens-create]').textContent).toContain('Créer un salon');
  });

  it('« Salons et soirées » : salon d’ami, ami seul (pas l’hôte, pas ne-pas-déranger), salon public, complet écarté, carte de création', async () => {
    await open('maintenant', [
      room({ id: 'a', title: 'Chez Zoé', host: 'Zoé', participants: 3 }), room({ id: 'b', title: 'Dune', host: 'bob' }),
      room({ id: 'c', title: 'Plein', host: 'eve', participants: 8, maxParticipants: 8 }),
    ], [friend('F1', 'Zoé', { watching: watching() }), friend('F2', 'Sam', { watching: watching({ title: 'Andor' }) }), friend('D1', 'Dan', { status: 'dnd', watching: watching() })]);
    const cards = $$('.ensh .hsn-row .hsn-card');
    expect(cards[0]!.textContent).toContain('Salon ouvert');
    expect(cards[0]!.querySelector('a')!.getAttribute('href')).toBe('#/party/a');
    expect(cards[1]!.querySelector('[data-hsn-join]')!.getAttribute('data-hsn-join')).toBe('F2');
    expect(cards[2]!.textContent).toContain('Salon public');
    expect(cards[2]!.textContent).toContain('Dune');
    expect($$('[data-hsn-join]')).toHaveLength(1);
    expect(detail().textContent).not.toContain('Plein');
    expect(cards[cards.length - 1]!.querySelector('[data-ens-create]')).not.toBeNull();
  });

  it('« Rejoindre Sam » envoie la demande d’entrée à l’ami', async () => {
    const f = friend('F2', 'Sam', { watching: watching({ title: 'Shōgun' }) });
    routes = (c) => (c.path.endsWith('/friends/F2/join-request') ? new Response(null, { status: 204 }) : c.path.startsWith('/party?') ? json({ rooms: [], nextCursor: null }) : undefined);
    getState().friends = [f];
    detail().innerHTML = '';
    showEnsemble('maintenant');
    await tick(60);
    $<HTMLButtonElement>('[data-hsn-join="F2"]').click();
    await tick(40);
    expect(calls.some((c) => c.method === 'POST' && c.path.endsWith('/friends/F2/join-request'))).toBe(true);
  });

  it('une émission au contenu identique ne remplace pas le nœud focalisé ; une réécriture réelle rend le focus', async () => {
    const f = friend('F2', 'Sam', { watching: watching() });
    await open('maintenant', [], [f]);
    const btn = $<HTMLButtonElement>('[data-hsn-join="F2"]');
    detail().hidden = false;
    btn.focus();
    setMyAvatar(null);
    await tick(10);
    expect($('[data-hsn-join="F2"]')).toBe(btn);
    getState().friends = [f, friend('F6', 'Zed', { watching: watching({ title: 'Andor' }) })];
    setMyAvatar(null);
    await tick(10);
    const next = $<HTMLButtonElement>('[data-hsn-join="F2"]');
    expect(next).not.toBe(btn);
    expect(document.activeElement).toBe(next);
  });

  it('activité en affiches (un événement par ami et par titre), sans carte texte ni carte des amis dans la colonne', async () => {
    const act = (id: string, kind: string, at: number, o: Record<string, unknown> = {}) => ({ id, pid: 'F1', handle: { name: 'Léa', tag: '1', full: 'Léa#1' }, avatarColor: '#3b3750', kind, at, media: { type: 'series', tmdbId: 7, title: 'Kaamelott', season: 1, episode: 21 }, ...o });
    getState().friends = [friend('F1', 'Léa')];
    routes = (c) => (c.path.startsWith('/party?') ? json({ rooms: [], nextCursor: null })
      : c.path.includes('/activity') ? json({ items: [act('a', 'started', 1000), act('b', 'finished', 2000), act('c', 'rated', 500, { rating: 4.5, media: { type: 'movie', tmdbId: 9, title: 'Dune' } })] }) : undefined);
    detail().innerHTML = '';
    showEnsemble('maintenant');
    await tick(80);
    expect($('#ens-h-friends')).toBeNull();
    expect($('#ens-h-act')).toBeNull();
    const cards = $$('.ensh-act');
    expect(cards).toHaveLength(2);
    expect(cards[0]!.textContent).toContain('Terminé');
    expect(cards[0]!.textContent).toContain('Kaamelott');
    expect(cards[0]!.getAttribute('href')).toBe('#/tv/7');
    expect(cards[1]!.textContent).toContain('★ 4,5');
    expect(cards[1]!.getAttribute('href')).toBe('#/movie/9');
  });

  it('échappe titre, hôte et nom d’ami', async () => {
    const evil = '<img src=x onerror=alert(1)>';
    await open('maintenant', [room({ id: 'a', title: evil, host: evil })], [friend('F5', evil, { watching: watching({ title: evil }) })]);
    expect(detail().querySelector('img[src="x"]')).toBeNull();
    expect(detail().innerHTML).toContain('&lt;img src=x onerror=alert(1)&gt;');
  });
});

describe('Salons publics', () => {
  it('liste tous les salons publics avec Entrer ; Complet est désactivé ; pas de bloc amis', async () => {
    await open('salons-publics', [room({ id: 'a', title: 'Ouvert', host: 'zoe' }), room({ id: 'f', title: 'Plein', participants: 8, maxParticipants: 8 })], [friend('F1', 'Zoé', { watching: watching() })]);
    expect($('.ens-tabs a[aria-current="page"]').textContent).toBe('Salons publics');
    expect($('[data-room="a"] a.wp-join').textContent).toBe('Entrer');
    expect($('[data-room="a"] a.wp-join').getAttribute('href')).toBe('#/party/a');
    const full = $<HTMLButtonElement>('[data-room="f"] .wp-join');
    expect(full.disabled).toBe(true);
    expect(full.textContent).toBe('Complet');
  });

  it('réponse périmée (autre montage entre-temps) : ignorée', async () => {
    let release: (r: Response) => void = () => undefined;
    const slow = new Promise<Response>((r) => { release = r; });
    let n = 0;
    routes = (c) => {
      if (!c.path.startsWith('/party?')) return undefined;
      n += 1;
      return n === 1 ? slow : json({ rooms: [room({ id: 'new', title: 'Nouveau' })], nextCursor: null });
    };
    detail().innerHTML = '';
    showEnsemble('salons-publics');
    showEnsemble('maintenant');
    await tick(40);
    expect(detail().textContent).toContain('Nouveau');
    release(json({ rooms: [room({ id: 'old', title: 'Ancien' })], nextCursor: null }));
    await tick(40);
    expect(detail().textContent).not.toContain('Ancien');
    expect(detail().textContent).toContain('Nouveau');
  });
});

describe('colonne latérale', () => {
  const side = (inv: unknown = { quota: 3, invites: [] }, act: unknown = { items: [] }) => {
    routes = (c) => (c.path.startsWith('/party?') ? json({ rooms: [], nextCursor: null })
      : c.path.endsWith('/invites') ? json(inv) : c.path.includes('/activity') ? json(act) : undefined);
  };
  const mount = async () => { detail().innerHTML = ''; showEnsemble('ce-soir'); await tick(60); };

  it('amis en ligne seulement, avec Inviter branché sur le flux d’invitation de salon', async () => {
    side();
    getState().friends = [friend('F1', 'Léa', { watching: watching({ title: 'Arrival' }) }), friend('F2', 'Tom', { status: 'away' }), friend('F3', 'Ines', { status: 'offline' })];
    const invited: string[] = [];
    registerSocialHook('inviteToParty', (pid) => { invited.push(pid); });
    await mount();
    const rows = $$('.ens-frow');
    expect(rows).toHaveLength(1);
    expect(rows[0]!.textContent).toContain('Léa');
    expect(rows[0]!.textContent).toContain('regarde Arrival');
    $<HTMLButtonElement>('[data-ens-invite="F1"]').click();
    expect(invited).toEqual(['F1']);
    expect($('.ens-all').textContent).toContain('3 amis');
  });

  it('aucun ami : message, pas de bouton Inviter', async () => {
    side();
    await mount();
    expect($$('[data-ens-invite]')).toHaveLength(0);
    expect($('.ens-side').textContent).toContain('Aucun ami pour l’instant');
  });

  it('échappe les pseudos et titres', async () => {
    side();
    getState().friends = [friend('F1', '<b>x</b>')];
    await mount();
    expect($('.ens-side b')).not.toBeNull();
    expect($('.ens-side').innerHTML).toContain('&lt;b&gt;x&lt;/b&gt;');
  });

  it('activité récente depuis le fil des amis', async () => {
    side(undefined, { items: [{ id: 'a1', pid: 'F1', handle: { name: 'Inès', tag: '1', full: 'Inès#1' }, avatarColor: '#fff', kind: 'finished', media: { type: 'movie', title: 'Dune 2' }, at: Date.now() - 12 * 60000 }] });
    await mount();
    expect($('.ens-act-list').textContent).toContain('Inès a terminé Dune 2');
    expect($('.ens-act-list').textContent).toContain('12 min');
  });

  it('billets restants : compte les billets libres ; rien s’il n’y en a pas ou si la route échoue', async () => {
    const inv = (state: string, id: string, extra = {}) => ({ id, code: 'c' + id, state, createdAt: '2026-01-01', sentAt: null, usedAt: null, revokedAt: null, message: null, picks: [], expiresAt: null, number: 1000, invitee: null, ...extra });
    side({ quota: 5, invites: [inv('free', '1'), inv('free', '2'), inv('free', '3', { revokedAt: '2026-02-01' }), inv('used', '4')] });
    await mount();
    expect($('.ens-tkt h2').textContent).toBe('Il te reste 2 billets');
    expect($('.ens-tkt a').getAttribute('href')).toBe('#/settings/account');
    side({ quota: 1, invites: [inv('used', '1')] });
    await mount();
    expect($$('.ens-tkt')).toHaveLength(0);
    routes = (c) => (c.path.startsWith('/party?') ? json({ rooms: [], nextCursor: null }) : undefined);
    await mount();
    expect($$('.ens-tkt')).toHaveLength(0);
  });
});
