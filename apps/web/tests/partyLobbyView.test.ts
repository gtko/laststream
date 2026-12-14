// Salon d'attente : gabarits sans état (gros boutons, lien d'invitation, vote) et sélecteur de titre du vote.
import fs from 'node:fs';
import path from 'node:path';
import { beforeAll, describe, expect, it, vi } from 'vitest';

let view: typeof import('../src/ui/partyLobbyView');
let picker: typeof import('../src/ui/partyLobbyPicker');

beforeAll(async () => {
  const page = fs.readFileSync(path.resolve(__dirname, '../index.html'), 'utf8');
  document.body.innerHTML = page.slice(page.indexOf('<body>') + 6, page.indexOf('</body>')).replace(/<script[\s\S]*?<\/script>/g, '');
  view = await import('../src/ui/partyLobbyView');
  picker = await import('../src/ui/partyLobbyPicker');
});

const html = (s: string) => { const d = document.createElement('div'); d.innerHTML = s; return d; };

describe('gabarits du salon d’attente', () => {
  it('gros bouton : libellé, ligne d’explication et pastille', () => {
    const b = html(view.actBtn('data-x', 'Discussion', '2 nouveaux messages', { cls: ' is-pri', badge: 2 })).querySelector('button')!;
    expect(b.className).toBe('pl-act is-pri');
    expect(b.querySelector('.pl-badge')!.textContent).toBe('2');
    expect(b.querySelector('.pl-act-s')!.textContent).toBe('2 nouveaux messages');
    expect(html(view.actBtn('data-x', 'Quitter', '')).querySelector('.pl-act-s, .pl-badge')).toBeNull();
  });

  it('réglage : un bouton radio par option, seul le choix courant est atteignable au clavier', () => {
    const d = html(view.seg('reactions', 'Réactions', [['float', 'Flottantes'], ['off', 'Off']], 'off'));
    expect([...d.querySelectorAll('[role="radio"]')].map((b) => (b as HTMLElement).tabIndex)).toEqual([-1, 0]);
  });

  it('lien d’invitation : places restantes, « Copié », champ manuel échappé', () => {
    const d = html(view.linkBoxHTML(3, { copied: true, manual: 'https://x/"><b>' }));
    expect(d.querySelector('.pl-link-note')!.textContent).toBe('sans compte : 1 place, 12 h');
    expect(d.querySelector('[data-pl-copy]')!.textContent).toBe('Copié');
    expect((d.querySelector('[data-pl-manual]') as HTMLInputElement).value).toBe('https://x/"><b>');
    expect(html(view.linkBoxHTML(0, { copied: false, manual: '' })).querySelector('[data-pl-manual]')).toBeNull();
  });

  it('vote : rien sans vote ; mon option marquée ; « Clore » pour l’hôte seulement', () => {
    expect(view.voteHTML(null, { mine: '', host: true, hostName: 'Greg' })).toBe('');
    const opts = [{ id: 'a', title: 'A', votes: 1 }, { id: 'b', title: 'B', votes: 3 }];
    const d = html(view.voteHTML(opts, { mine: 'b', host: false, hostName: 'Greg' }));
    expect(d.querySelector('.is-mine')!.getAttribute('data-pl-vote')).toBe('b');
    expect(d.querySelector('[data-pl-vote-close]')).toBeNull();
  });
});

describe('sélecteur de titre du vote', () => {
  it('ouvert une seule fois, Annuler le ferme et rend le focus à « Changer de titre »', () => {
    const host = document.createElement('div');
    host.innerHTML = '<button data-pl-change>Changer</button>';
    document.body.appendChild(host);
    const start = vi.fn(() => true);
    picker.openVotePicker(host, [{ type: 'movie', tmdbId: 1, title: 'Dune' }], start);
    picker.openVotePicker(host, [], start);
    expect(host.querySelectorAll('.pl-pick')).toHaveLength(1);
    expect(picker.pickerOpen()).toBe(true);
    (host.querySelector('[data-pl-pick-cancel]') as HTMLButtonElement).click();
    expect(picker.pickerOpen()).toBe(false);
    expect(document.activeElement).toBe(host.querySelector('[data-pl-change]'));
    picker.closePicker();
    host.remove();
  });
});
