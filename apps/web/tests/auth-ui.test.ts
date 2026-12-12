import { beforeAll, describe, expect, it, vi } from 'vitest';
import { reloadSettings, SETTINGS_STORAGE_KEY } from '../src/data/config';

const calls: Array<{ url: string; body: string }> = [];
let goodPin = '1234';

beforeAll(() => {
  localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify({ base: 'http://localhost:7000', config: 'x' }));
  reloadSettings();
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    calls.push({ url: String(url), body: String(init?.body ?? '') });
    const pin = JSON.parse(String(init?.body ?? '{}')).pin;
    if (pin === goodPin) return new Response(JSON.stringify({ token: 'pt', expiresAt: new Date(Date.now() + 3e9).toISOString() }), { status: 200 });
    return new Response(JSON.stringify({ error: 'invalid_pin' }), { status: 403 });
  }));
});

const tick = (ms = 20) => new Promise((r) => setTimeout(r, ms));
const press = (digits: string) => digits.split('').forEach((d) => (document.querySelector(`[data-pin-key="${d}"]`) as HTMLElement).click());

describe('clavier PIN', () => {
  it('refuse un mauvais code puis déverrouille avec le bon', async () => {
    const { pinPad } = await import('../src/ui/auth-ui');
    const ok = vi.fn(async () => undefined);
    pinPad({ title: 'Code de Greg', profile: { id: 'p1', name: 'Greg' }, onOk: ok });
    expect(document.querySelector('.pin-title')!.textContent).toBe('Code de Greg');
    press('0000');
    await tick();
    expect(document.querySelector('.pin-msg')!.textContent).toBe('Code incorrect.');
    expect(ok).not.toHaveBeenCalled();
    press('1234');
    await tick();
    expect(ok).toHaveBeenCalledTimes(1);
    expect(calls.at(-1)!.url).toBe('http://localhost:7000/user/profiles/p1/unlock');
    const { validProfileToken } = await import('../src/data/session');
    void validProfileToken; // le jeton n'est gardé que dans une session ouverte
  });

  it('plusieurs adultes : on choisit le profil avant de taper son code', async () => {
    const { pinPad } = await import('../src/ui/auth-ui');
    const ok = vi.fn(async () => undefined);
    const choices = [{ id: 'a1', name: 'Ana' }, { id: 'a2', name: 'Bob' }];
    pinPad({ title: 'Code adulte', choices, onOk: ok });
    const bob = document.querySelector('[data-pin-who="a2"]') as HTMLElement;
    expect(bob.getAttribute('aria-pressed')).toBe('false');
    bob.click();
    expect(document.querySelector('[data-pin-who="a2"]')!.getAttribute('aria-pressed')).toBe('true');
    press('1234');
    await tick();
    expect(ok).toHaveBeenCalledWith(choices[1]);
    expect(calls.at(-1)!.url).toBe('http://localhost:7000/user/profiles/a2/unlock');
  });

  it('accepte aussi le clavier physique', async () => {
    const { pinPad } = await import('../src/ui/auth-ui');
    const ok = vi.fn(async () => undefined);
    pinPad({ title: 'Code', profile: { id: 'p2', name: 'Léo' }, onOk: ok });
    '1234'.split('').forEach((key) => document.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true })));
    await tick();
    expect(ok).toHaveBeenCalledTimes(1);
  });
});

describe('« Qui regarde ? » avec beaucoup de profils', () => {
  it('jusqu’à 6 tuiles : la grille habituelle ; au-delà, des lignes de même longueur', async () => {
    const { gridOpen } = await import('../src/ui/auth-ui');
    expect(gridOpen(6)).not.toContain('is-many');
    expect(gridOpen(12)).toContain('--pf-cols:6'); // 2 lignes de 6, pas 5 + 5 + 2
    expect(gridOpen(13)).toContain('--pf-cols:7');
    expect(gridOpen(18)).toContain('--pf-cols:6'); // 3 lignes
    expect(gridOpen(40)).toContain('--pf-cols:8'); // plafond
  });
});
