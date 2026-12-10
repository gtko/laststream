import { afterEach, describe, expect, it, vi } from 'vitest';

const detail = vi.hoisted(() => ({ el: null as HTMLElement | null }));
const memory = vi.hoisted(() => ({ count: 2, forget: vi.fn() }));
vi.mock('../src/ui/dom.js', () => ({
  get detailEl() { return detail.el; },
  toast: vi.fn(),
}));
vi.mock('../src/player/memory', () => ({ rememberedCount: () => memory.count, forgetAllMemory: memory.forget }));
vi.mock('../src/data/auth', async (orig) => ({ ...(await orig<typeof import('../src/data/auth')>()), isKidProfile: () => false, pushPrefs: vi.fn() }));

import { getLangPrefs } from '../src/data/langPrefs';
import { langRulesCard, langRulesChange, langRulesClick, langRulesToggle } from '../src/ui/settings-langrules';
import { openDialog } from '../src/ui/socialConvDialog';
import { avatarPicker, avatarPickerHTML } from '../src/ui/avatar-picker';

afterEach(() => { document.body.innerHTML = ''; });

describe('règles de langue', () => {
  it('carte : un choix par genre, interrupteur, liste et « Tout oublier »', () => {
    detail.el = document.createElement('div');
    detail.el.innerHTML = langRulesCard();
    document.body.append(detail.el);
    const sel = detail.el.querySelector('select[data-kind="anime"]') as HTMLSelectElement;
    expect(sel).not.toBeNull();
    expect(langRulesToggle('autre', true)).toBe(false);
    expect(langRulesToggle('lang-dubonly', true)).toBe(true);
    expect(getLangPrefs().dubOnly).toBe(true);
    langRulesToggle('lang-dubonly', false);
    const fresh = detail.el.querySelector('select[data-kind="anime"]') as HTMLSelectElement;
    fresh.value = (fresh.options[1] as HTMLOptionElement).value;
    expect(langRulesChange(fresh)).toBe(true);
    const other = document.createElement('input');
    other.dataset.setPref = 'autre';
    expect(langRulesChange(other)).toBe(false);
    const forget = detail.el.querySelector('[data-set-forget-lang]') as HTMLElement;
    expect(langRulesClick(forget)).toBe(true);
    expect(memory.forget).toHaveBeenCalled();
    expect(langRulesClick(document.body)).toBe(false);
  });
});

describe('boîte de dialogue des discussions', () => {
  it('confirme quand c’est valide, affiche l’erreur, piège Tab et ferme à Échap', async () => {
    const opener = document.createElement('button');
    document.body.append(opener);
    let fail = true;
    const d = openDialog({
      title: 'Nouveau groupe', confirmLabel: 'Créer', opener,
      build(body, ctl) {
        const input = document.createElement('input');
        body.append(input);
        ctl.setValid(true);
      },
      onConfirm: async () => { if (fail) throw new Error('Refusé'); },
    });
    const ok = d.el.querySelector('.is-accent') as HTMLButtonElement;
    ok.click();
    await vi.waitFor(() => expect(d.el.querySelector('.cvd-err')?.textContent).toBe('Refusé'));
    const input = d.el.querySelector('input') as HTMLInputElement;
    input.focus();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true }));
    ok.focus();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true }));
    expect(document.activeElement).toBe(input);
    fail = false;
    ok.click();
    await vi.waitFor(() => expect(d.el.isConnected).toBe(false));
    expect(document.activeElement).toBe(opener);
  });

  it('Échap et clic sur le voile ferment la boîte', () => {
    const d = openDialog({ title: 'T', confirmLabel: 'OK', build: () => {}, onConfirm: async () => {} });
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(d.el.isConnected).toBe(false);
    const d2 = openDialog({ title: 'T', confirmLabel: 'OK', build: () => {}, onConfirm: async () => {} });
    (d2.el.parentElement as HTMLElement).dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    expect(d2.el.isConnected).toBe(false);
  });
});

describe('sélecteur d’avatars', () => {
  it('suit le passage en profil enfant tant qu’on n’a rien choisi', () => {
    const node = document.createElement('div');
    node.innerHTML = avatarPickerHTML();
    const picker = avatarPicker(node, { avatar: null, isKid: false });
    picker.kidChanged(true);
    expect(node.querySelector('[data-av-tab="enfants"]')?.getAttribute('aria-pressed')).toBe('true');
    expect(picker.value()).toBeNull();
  });
});
