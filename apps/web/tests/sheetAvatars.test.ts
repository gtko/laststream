import { beforeAll, describe, expect, it } from 'vitest';
import { reloadSettings, SETTINGS_STORAGE_KEY } from '../src/data/config';

let avatarHTML: typeof import('../src/ui/socialFmt').avatarHTML;
let openSheet: typeof import('../src/ui/sheet').openSheet;

const COL = 'col:pokemon:pikachu';
const frame = () => new Promise((r) => setTimeout(r, 30));

beforeAll(async () => {
  document.body.innerHTML = '<div id="app"></div><div id="detail"></div>';
  localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify({ base: 'https://srv.example', config: '' }));
  reloadSettings();
  ({ avatarHTML } = await import('../src/ui/socialFmt'));
  ({ openSheet } = await import('../src/ui/sheet'));
});

describe('avatars dans une feuille', () => {
  it('pose l’illustration des avatars présents à l’ouverture et ajoutés ensuite', async () => {
    const sheet = openSheet({ title: 'Avec qui ?', html: avatarHTML({ handle: { name: 'Bastien' }, avatarColor: '#7c3aed', avatar: COL }, 'ss-av-m') + '<div data-slot></div>' });
    await frame();
    expect(sheet.el.querySelector('.ss-av img')).not.toBeNull();
    const slot = sheet.el.querySelector<HTMLElement>('[data-slot]')!;
    slot.innerHTML = avatarHTML({ handle: { name: 'Jessica' }, avatarColor: '#ec4899', avatar: COL }, 'ss-av-m');
    await frame();
    expect(slot.querySelector('.ss-av img')).not.toBeNull();
    sheet.close(true);
  });
});
