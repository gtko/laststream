// Télécommande, côté écran : les commandes du téléphone (faux serveur WebSocket) déplacent un focus qui reste visible.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../src/data/userApi', () => ({
  call: vi.fn(async () => ({ id: 'A'.repeat(22), token: 'tok' })),
  UserApiError: class extends Error { status = 0; },
}));
vi.mock('../src/data/config', () => ({ requireBase: () => 'https://app.test' }));
vi.mock('../src/player/sessionLoader.js', () => ({
  closePlayer: vi.fn(), isPlayerFull: () => false, isPlayerOpen: () => false, leavePlayer: vi.fn(), loadedPlayer: () => null,
}));
vi.mock('../src/ui/dom.js', () => ({ toast: vi.fn() }));
vi.mock('../src/ui/backStack.js', () => ({ hasLayers: () => false }));
vi.mock('../src/ui/router.js', () => ({ goBack: vi.fn() }));
vi.mock('../src/ui/state.js', () => ({ state: { inDetail: false } }));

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
});
