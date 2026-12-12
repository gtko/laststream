// Menu du profil du rail latéral (bureau et TV) : actions selon le compte, bascule liste ↔ menu.
import { describe, expect, it } from 'vitest';
import { inProfileMode, profileMenuHTML, setProfileMode } from '../src/ui/tvRailProfile';

const rail = (html: string) => {
  const r = document.createElement('nav');
  r.innerHTML = '<div class="tvr-list"></div><div class="tvr-foot"><button data-tvr-profile aria-expanded="false"></button></div>' + html;
  return r;
};

describe('menu du profil du rail', () => {
  it('actions selon le compte, nom échappé', () => {
    const r = rail(profileMenuHTML({ canSwitch: false, server: true, owner: false, feedback: false }, '<b>Léa</b>'));
    expect(Array.from(r.querySelectorAll<HTMLElement>('.tvr-plist .tvr-i')).map((e) => e.dataset.tvr)).toEqual(['stats', 'features', 'logout']);
    expect(r.querySelector('.tvr-pback')!.innerHTML).toContain('&lt;b&gt;Léa&lt;/b&gt;');
    expect(r.querySelector('.tvr-pmenu')!.hasAttribute('hidden')).toBe(true);
  });

  it('bascule : la liste se masque, le menu s’affiche, l’avatar dit qu’il est ouvert', () => {
    const r = rail(profileMenuHTML({ canSwitch: true, server: true, owner: true, feedback: true }, 'A'));
    expect(setProfileMode(r, true)).toBe(true);
    expect(inProfileMode(r)).toBe(true);
    expect(r.querySelector('.tvr-list')!.hasAttribute('hidden')).toBe(true);
    expect(r.querySelector('.tvr-pmenu')!.hasAttribute('hidden')).toBe(false);
    expect(r.querySelector('[data-tvr-profile]')!.getAttribute('aria-expanded')).toBe('true');
    expect(setProfileMode(r, true)).toBe(false);
    setProfileMode(r, false);
    expect(inProfileMode(r)).toBe(false);
    expect(r.querySelector('.tvr-foot')!.hasAttribute('hidden')).toBe(false);
  });
});
