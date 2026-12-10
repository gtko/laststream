// Récap mensuel sur l'accueil : carte posée en tête (fenêtre du récap), écartée par la croix, offre de notification, récap
// vide ou en échec (pas de carte), notification quand l'app est en arrière-plan (un clic ouvre le récap).
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const ctl = vi.hoisted(() => ({ month: 1, empty: false, fail: false, hidden: false }));
vi.mock('../src/data/auth', async (orig) => ({ ...(await orig<typeof import('../src/data/auth')>()), isServerMode: () => true, isKidProfile: () => false }));
vi.mock('../src/data/retro', async (orig) => ({
  ...(await orig<typeof import('../src/data/retro')>()),
  isRecapWindow: () => true,
  recapMonthFor: () => ({ year: 2026, month: ctl.month }),
}));
vi.mock('../src/ui/retro.js', () => ({
  computeFor: vi.fn(async () => { if (ctl.fail) throw new Error('hors ligne'); return { empty: ctl.empty, month: ctl.month }; }),
  recapCardHTML: (_r: unknown, ym: string, offer: boolean) => '<div class="recap" data-ym="' + ym + '"><button data-recap-close>×</button>' +
    (offer ? '<button data-recap-notify>Me prévenir</button><p data-recap-note hidden></p>' : '') + '</div>',
  recapTitle: () => 'Ton récap est prêt',
  recapLine: () => '12 h · 5 films',
}));

class FakeNotification {
  static permission: NotificationPermission = 'default';
  static requestPermission = vi.fn(async () => 'granted' as NotificationPermission);
  static made: FakeNotification[] = [];
  onclick: (() => void) | null = null;
  close = vi.fn();
  constructor(public title: string, public opts: NotificationOptions) { FakeNotification.made.push(this); }
}

let mod: typeof import('../src/ui/recapCard');
const settle = async () => { for (let i = 0; i < 10; i++) await new Promise<void>((r) => setTimeout(r, 0)); };
const slot = () => document.getElementById('recap-slot');

beforeAll(async () => {
  vi.stubGlobal('Notification', FakeNotification);
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => ctl.hidden });
  const us = await import('../src/data/userStore');
  us.setUserStore(new us.LocalUserStore());
  mod = await import('../src/ui/recapCard');
});

beforeEach(() => {
  document.body.innerHTML = '<div id="cont-slot"></div>';
  ctl.month += 1;
  ctl.empty = false;
  ctl.fail = false;
  ctl.hidden = false;
  FakeNotification.permission = 'default';
  FakeNotification.made = [];
});

afterEach(() => { localStorage.clear(); });

describe('carte du récap mensuel', () => {
  it('posée avant « Reprendre », écartée par la croix pour ce mois', async () => {
    mod.mountRecapCard();
    await settle();
    expect(slot()!.nextElementSibling!.id).toBe('cont-slot');
    expect(slot()!.querySelector('.recap')!.getAttribute('data-ym')).toBe(mod.recapKey({ year: 2026, month: ctl.month }));
    (slot()!.querySelector('[data-recap-close]') as HTMLElement).click();
    expect(slot()).toBeNull();
    mod.mountRecapCard();
    await settle();
    expect(slot()).toBeNull();
  });

  it('« Me prévenir chaque mois » demande la permission et le confirme', async () => {
    mod.mountRecapCard();
    await settle();
    const btn = slot()!.querySelector('[data-recap-notify]') as HTMLElement;
    btn.click();
    await settle();
    expect(FakeNotification.requestPermission).toHaveBeenCalled();
    expect(btn.hidden).toBe(true);
    const note = slot()!.querySelector('[data-recap-note]') as HTMLElement;
    expect(note.hidden).toBe(false);
    expect(note.textContent).toContain('prévenu');
  });

  it('récap vide ou en échec : pas de carte', async () => {
    ctl.empty = true;
    mod.mountRecapCard();
    await settle();
    expect(slot()).toBeNull();
    ctl.month += 1;
    ctl.fail = true;
    mod.mountRecapCard();
    await settle();
    expect(slot()).toBeNull();
  });

  it('app en arrière-plan, notifications permises : une notification, un clic ouvre le récap', async () => {
    FakeNotification.permission = 'granted';
    ctl.hidden = true;
    mod.mountRecapCard();
    await settle();
    expect(FakeNotification.made).toHaveLength(1);
    const n = FakeNotification.made[0]!;
    expect(n.title).toBe('Ton récap est prêt');
    expect(n.opts.body).toBe('12 h · 5 films');
    n.onclick!();
    expect(location.hash).toBe('#/retro/' + mod.recapKey({ year: 2026, month: ctl.month }));
    expect(n.close).toHaveBeenCalled();
  });
});
