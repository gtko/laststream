// Télécommande, côté écran : les commandes du téléphone (faux serveur WebSocket) déplacent un focus qui reste visible.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../src/data/userApi', () => ({
  call: vi.fn(async () => ({ id: 'A'.repeat(22), token: 'tok' })),
  UserApiError: class extends Error { status = 0; },
}));
vi.mock('../src/data/config', () => ({ requireBase: () => 'https://app.test' }));
vi.mock('../src/player/sessionLoader', () => ({
  closePlayer: vi.fn(), isPlayerFull: () => false, isPlayerOpen: () => false, leavePlayer: vi.fn(), loadedPlayer: () => null,
}));
vi.mock('../src/ui/dom.js', () => ({ toast: vi.fn() }));
vi.mock('../src/ui/backStack', () => ({ hasLayers: () => false }));
vi.mock('../src/ui/router.js', () => ({ goBack: vi.fn() }));
vi.mock('../src/ui/state.js', () => ({ state: { inDetail: false } }));
const openTitle = vi.fn(async () => true);
vi.mock('../src/ui/remoteBrowse', () => ({
  homeRows: () => [{ t: 'Top 10', items: [] }],
  findTitles: async (q: string) => (q === 'boom' ? Promise.reject(new Error('x')) : [{ k: 'movie:1', n: q, p: '', y: '' }]),
  titleDetail: async (key: string) => ({ k: key }),
  openTitle: (...a: unknown[]) => openTitle(...(a as [])),
}));

class FakeSocket {
  static last: FakeSocket | null = null;
  static OPEN = 1;
  readyState = 1;
  sent: Record<string, unknown>[] = [];
  onmessage: ((e: { data: string }) => void) | null = null;
  onclose: ((e: { code: number }) => void) | null = null;
  constructor(public url: string) { FakeSocket.last = this; }
  send(raw: string): void { this.sent.push(JSON.parse(raw)); }
  push(m: object): void { this.onmessage?.({ data: JSON.stringify(m) }); }
  close(): void { /* rien */ }
}

beforeEach(() => { localStorage.clear(); vi.stubGlobal('WebSocket', FakeSocket); FakeSocket.last = null; });
afterEach(() => { vi.unstubAllGlobals(); document.body.replaceChildren(); });

describe('télécommande : écran piloté', () => {
  it('une flèche du téléphone joue la touche sur l’élément actif, avec un focus visible et marqué', async () => {
    const screen = await import('../src/remote/screen');
    const stop = screen.startArming();
    await vi.waitFor(() => expect(FakeSocket.last).not.toBeNull());
    const ws = FakeSocket.last as FakeSocket;
    ws.push({ t: 'hello', remotes: [] });
    expect(ws.sent).toContainEqual({ t: 'arm' });

    const [a, b] = ['a', 'b'].map((txt) => { const el = document.createElement('button'); el.textContent = txt; return el; }) as [HTMLButtonElement, HTMLButtonElement];
    document.body.append(a, b);
    a.focus();
    // La vue gère la flèche elle-même (comme les rangées de l'accueil) : focus() est alors celui de withVisibleFocus.
    let patched = false;
    const native = HTMLElement.prototype.focus;
    a.addEventListener('keydown', (e) => {
      if (e.key !== 'ArrowRight') return;
      patched = HTMLElement.prototype.focus !== native;
      b.focus();
      e.preventDefault();
    });
    ws.push({ t: 'cmd', c: { a: 'nav', d: 'right' } });
    await vi.waitFor(() => expect(document.activeElement).toBe(b));
    expect(patched).toBe(true);
    expect(HTMLElement.prototype.focus).toBe(native);
    expect(b.hasAttribute('data-remote-focus')).toBe(true);
    expect(a.hasAttribute('data-remote-focus')).toBe(false);
    stop();
  });

  it('demandes « Parcourir » : réponse adressée au seul téléphone qui demande, ouverture d’un titre', async () => {
    vi.resetModules();
    const screen = await import('../src/remote/screen');
    const stop = screen.startArming();
    await vi.waitFor(() => expect(FakeSocket.last).not.toBeNull());
    const ws = FakeSocket.last as FakeSocket;
    ws.push({ t: 'hello', remotes: [] });
    const data = () => ws.sent.filter((m) => m.t === 'data');
    ws.push({ t: 'cmd', rid: 'r1', c: { a: 'browse', r: 1 } });
    ws.push({ t: 'cmd', rid: 'r1', c: { a: 'find', q: 'dune', r: 2 } });
    ws.push({ t: 'cmd', rid: 'r2', c: { a: 'detail', key: 'tv:2', r: 3 } });
    ws.push({ t: 'cmd', rid: 'r1', c: { a: 'find', q: 'boom', r: 4 } });
    await vi.waitFor(() => expect(data().length).toBe(4));
    expect(data()).toEqual([
      { t: 'data', rid: 'r1', d: { kind: 'rows', rows: [{ t: 'Top 10', items: [] }], r: 1 } },
      { t: 'data', rid: 'r1', d: { kind: 'find', q: 'dune', items: [{ k: 'movie:1', n: 'dune', p: '', y: '' }], r: 2 } },
      { t: 'data', rid: 'r2', d: { kind: 'detail', title: { k: 'tv:2' }, r: 3 } },
      { t: 'data', rid: 'r1', d: { kind: 'error', r: 4 } },
    ]);
    ws.push({ t: 'cmd', rid: 'r1', c: { a: 'open', key: 'movie:603', play: true } });
    await vi.waitFor(() => expect(openTitle).toHaveBeenCalledWith('movie:603', true));
    expect(data().length).toBe(4);
    stop();
  });

  it('saisie au téléphone : la demande part dans l’état, seul le texte de la demande en cours est remis au champ', async () => {
    vi.resetModules();
    const screen = await import('../src/remote/screen');
    const stop = screen.startArming();
    await vi.waitFor(() => expect(FakeSocket.last).not.toBeNull());
    const ws = FakeSocket.last as FakeSocket;
    ws.push({ t: 'hello', remotes: [] });
    const got: unknown[] = [];
    screen.requestInput({ n: 5, label: 'Code', kind: 'text', value: 'K' }, (c) => got.push(c));
    const states = () => ws.sent.filter((m) => m.t === 'state').map((m) => (m.s as { input: unknown }).input);
    expect(states().at(-1)).toEqual({ n: 5, label: 'Code', kind: 'text', value: 'K' });
    ws.push({ t: 'cmd', rid: 'r1', c: { a: 'text', v: 'old', n: 4, go: false } });
    ws.push({ t: 'cmd', rid: 'r1', c: { a: 'text', v: 'K7', n: 5, go: true } });
    await vi.waitFor(() => expect(got).toEqual([{ v: 'K7', n: 5, go: true }]));
    screen.requestInput(null);
    expect(states().at(-1)).toBeNull();
    ws.push({ t: 'cmd', rid: 'r1', c: { a: 'text', v: 'late', n: 5, go: false } });
    await Promise.resolve();
    expect(got).toHaveLength(1);
    stop();
  });
});
