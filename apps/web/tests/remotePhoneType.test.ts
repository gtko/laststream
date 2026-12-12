// Téléphone télécommande, onglet « Saisie » : la TV demande un texte, le téléphone l'écrit en direct puis valide.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanInput } from '../src/remote/phoneType';

class FakeSocket {
  static last: FakeSocket | null = null;
  static OPEN = 1;
  readyState = 1;
  sent: Record<string, unknown>[] = [];
  onmessage: ((e: { data: string }) => void) | null = null;
  onclose: ((e: { code: number }) => void) | null = null;
  constructor(public url: string) { FakeSocket.last = this; }
  send(raw: string): void { this.sent.push(JSON.parse(raw).c); }
  push(m: object): void { this.onmessage?.({ data: JSON.stringify(m) }); }
  close(): void { /* rien */ }
}

const ID = 'A'.repeat(22);
const $ = (sel: string): HTMLElement => document.querySelector(sel) as HTMLElement;

async function mount(): Promise<FakeSocket> {
  vi.resetModules();
  localStorage.clear();
  history.replaceState(null, '', '/#/telecommande/' + ID + '.' + 'b'.repeat(22));
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ rid: 'r1', token: 'tok' }), { status: 200 })));
  vi.stubGlobal('WebSocket', FakeSocket);
  await import('../src/remote/phone');
  await vi.waitFor(() => expect(FakeSocket.last).not.toBeNull());
  const ws = FakeSocket.last as FakeSocket;
  ws.push({ t: 'hello', screen: true, state: { player: null } });
  return ws;
}

describe('saisie au téléphone : demande de l’écran', () => {
  it('demande vérifiée : numéro entier, type connu, textes bornés', () => {
    expect(cleanInput(null)).toBeNull();
    expect(cleanInput({ n: -1 })).toBeNull();
    expect(cleanInput({ n: 1.5 })).toBeNull();
    expect(cleanInput({ n: 3, label: 'Code', kind: 'password', value: 'ab' })).toEqual({ n: 3, label: 'Code', kind: 'password', value: 'ab' });
    expect(cleanInput({ n: 3, kind: 'eval', value: 5 })).toEqual({ n: 3, label: 'Saisir un texte', kind: 'text', value: '' });
    expect((cleanInput({ n: 1, label: 'x'.repeat(500) }) as { label: string }).label).toHaveLength(120);
  });
});

describe('page du téléphone : onglet Saisie', () => {
  beforeEach(() => { FakeSocket.last = null; vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] }); });
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); document.body.replaceChildren(); });

  it('la TV demande un texte : l’onglet s’ouvre, chaque frappe part, Valider envoie go, puis retour à l’onglet d’avant', async () => {
    vi.useRealTimers();
    const ws = await mount();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    $('[data-tab="browse"]').click();
    ws.sent.length = 0;
    ws.push({ t: 'state', s: { player: null, input: { n: 7, label: 'Code ou lien d’invitation du salon', kind: 'url', value: 'K7' } } });
    expect($('[data-panel="type"]').hidden).toBe(false);
    expect($('[data-tab="type"]').hidden).toBe(false);
    expect($('[data-type-label]').textContent).toBe('Code ou lien d’invitation du salon');
    const field = $('[data-type-in]') as HTMLInputElement;
    expect(field.value).toBe('K7');
    expect(field.type).toBe('url');

    field.value = 'K7Q';
    field.dispatchEvent(new Event('input'));
    field.value = 'K7Q2';
    field.dispatchEvent(new Event('input'));
    expect(ws.sent).toEqual([]);
    vi.advanceTimersByTime(200);
    expect(ws.sent).toEqual([{ a: 'text', v: 'K7Q2', n: 7, go: false }]);

    // Même demande republiée (état toutes les secondes) : rien ne bouge, le texte tapé reste.
    ws.push({ t: 'state', s: { player: null, input: { n: 7, label: 'Code', kind: 'url', value: 'K7' } } });
    expect(field.value).toBe('K7Q2');

    ($('[data-type-form] [type="submit"]') as HTMLButtonElement).click();
    expect(ws.sent.at(-1)).toEqual({ a: 'text', v: 'K7Q2', n: 7, go: true });

    ws.push({ t: 'state', s: { player: null, input: null } });
    expect($('[data-panel="type"]').hidden).toBe(true);
    expect($('[data-tab="type"]').hidden).toBe(true);
    expect($('[data-panel="browse"]').hidden).toBe(false);
  });

  it('mot de passe : champ masqué ; Coller ajoute le presse-papiers et l’envoie', async () => {
    Object.defineProperty(navigator, 'clipboard', { value: { readText: async () => 'XYZ' }, configurable: true });
    vi.useRealTimers();
    const ws = await mount();
    ws.sent.length = 0;
    ws.push({ t: 'state', s: { player: null, input: { n: 2, label: 'Mot de passe', kind: 'password', value: '' } } });
    const field = $('[data-type-in]') as HTMLInputElement;
    expect(field.type).toBe('password');
    expect($('[data-type-paste]').hidden).toBe(false);
    $('[data-type-paste]').click();
    await vi.waitFor(() => expect(ws.sent).toEqual([{ a: 'text', v: 'XYZ', n: 2, go: false }]));
    Object.defineProperty(navigator, 'clipboard', { value: undefined, configurable: true });
  });
});
