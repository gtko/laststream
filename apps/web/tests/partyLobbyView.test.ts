// Salon d'attente : gabarits sans état (gros boutons, lien d'invitation, vote) et sélecteur de titre du vote.
import fs from 'node:fs';
import path from 'node:path';
import { beforeAll, describe, expect, it, vi } from 'vitest';

let view: typeof import('../src/ui/partyLobbyView');
let picker: typeof import('../src/ui/partyLobbyPicker');
let keys: typeof import('../src/ui/partyLobbyKeys');
let model: typeof import('../src/party/lobbyModel');

beforeAll(async () => {
  const page = fs.readFileSync(path.resolve(__dirname, '../index.html'), 'utf8');
  document.body.innerHTML = page.slice(page.indexOf('<body>') + 6, page.indexOf('</body>')).replace(/<script[\s\S]*?<\/script>/g, '');
  view = await import('../src/ui/partyLobbyView');
  picker = await import('../src/ui/partyLobbyPicker');
  keys = await import('../src/ui/partyLobbyKeys');
  model = await import('../src/party/lobbyModel');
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

describe('panneau des sources : filtres', () => {
  it('Toutes, puis chaque qualité et chaque langue présentes ; une seule valeur ne fait pas de filtre', () => {
    const f = model.sourceFilters(['VF · 4K', 'VF · 1080p', 'VOSTFR · 4K']);
    expect(f).toEqual([{ id: '', n: 3 }, { id: '4K', n: 2 }, { id: '1080p', n: 1 }, { id: 'VF', n: 2 }, { id: 'VOSTFR', n: 1 }]);
    expect(model.sourceFilters(['VF · 4K', 'VF · 4K'])).toEqual([{ id: '', n: 2 }]);
    expect(model.matchesSourceFilter('VF · 4K', '4K')).toBe(true);
    expect(model.matchesSourceFilter('VF · 1080p', '4K')).toBe(false);
    expect(model.matchesSourceFilter('VF · 1080p', '')).toBe(true);
  });

  it('boutons de filtre : le courant est enfoncé, rien sans choix', () => {
    const d = html(view.sourceFiltersHTML([{ id: '', n: 3 }, { id: '4K', n: 2 }], '4K'));
    expect(d.querySelector('[aria-pressed="true"]')!.getAttribute('data-pl-src-filter')).toBe('4K');
    expect(d.querySelector('[data-pl-src-filter=""]')!.textContent).toBe('Toutes 3');
    expect(view.sourceFiltersHTML([{ id: '', n: 3 }], '')).toBe('');
  });

  it('lignes : la choisie seule au Tab, sinon la première', () => {
    const row = (key: string, selected: boolean) => ({ key, label: 'VF · 4K', meta: '', selected, badge: null, warn: null, provider: '', others: 0, release: '', detail: '' });
    const d = html(view.sourceListHTML([row('a', false), row('b', true)], (k) => 'id-' + k));
    expect([...d.querySelectorAll<HTMLElement>('[data-pl-source]')].map((b) => b.tabIndex)).toEqual([-1, 0]);
    const d2 = html(view.sourceListHTML([row('a', false), row('b', false)], (k) => 'id-' + k));
    expect(d2.querySelector<HTMLElement>('[data-key="id-a"]')!.tabIndex).toBe(0);
  });
});

describe('invitation sans compte', () => {
  it('liens de partage WhatsApp et Telegram ; Discord copie', () => {
    expect(view.shareUrl('whatsapp', 'https://x/j?t=1', 'Viens')).toBe('https://wa.me/?text=Viens%20https%3A%2F%2Fx%2Fj%3Ft%3D1');
    expect(view.shareUrl('telegram', 'https://x/j', 'Viens')).toBe('https://t.me/share/url?url=https%3A%2F%2Fx%2Fj&text=Viens');
    expect(view.shareUrl('discord', 'https://x/j', 'Viens')).toBe('');
  });

  it('carte : en TV le QR seul, ailleurs les messageries (désactivées tant que le lien manque)', () => {
    const tv = html(view.inviteCardHTML('https://laststream.app/j/abc', { tv: true, canShare: false, copied: false }));
    expect(tv.querySelector('[data-pl-share]')).toBeNull();
    expect(tv.querySelector('.pl-inv-s')!.textContent).toContain('laststream.app/…');
    const pc = html(view.inviteCardHTML('', { tv: false, canShare: true, copied: true }));
    expect([...pc.querySelectorAll<HTMLButtonElement>('[data-pl-share]')].every((b) => b.disabled)).toBe(true);
    expect(pc.querySelector('[data-pl-copy]')!.textContent).toBe('Copié');
    expect(pc.querySelector('.pl-inv-wait')).not.toBeNull();
  });

  it('confirmation de fermeture : Fermer le salon puis Rester', () => {
    const d = html(view.leavePaneHTML());
    expect([...d.querySelectorAll('.pl-act')].map((b) => b.querySelector('.pl-act-t')!.textContent)).toEqual(['Fermer le salon', 'Rester']);
  });
});

describe('flèches du salon', () => {
  const key = (k: string, extra: KeyboardEventInit = {}) => new KeyboardEvent('keydown', { key: k, cancelable: true, ...extra });

  it('groupe radio : passe au voisin et le choisit, en boucle ; touche maintenue ignorée', () => {
    const g = html('<div role="radiogroup"><button role="radio">a</button><button role="radio">b</button></div>');
    document.body.appendChild(g);
    const [a, b] = [...g.querySelectorAll<HTMLButtonElement>('button')] as [HTMLButtonElement, HTMLButtonElement];
    const clicked = vi.fn();
    b.addEventListener('click', clicked);
    const ev = key('ArrowDown');
    keys.groupArrow(ev, a, true);
    expect(ev.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(b);
    expect(clicked).toHaveBeenCalledTimes(1);
    keys.groupArrow(key('ArrowUp', { repeat: true }), b, true);
    expect(document.activeElement).toBe(b);
    g.remove();
  });

  it('hors groupe et hors TV : rien', () => {
    delete document.documentElement.dataset.device;
    const ev = key('ArrowRight');
    keys.groupArrow(ev, null, false);
    expect(ev.defaultPrevented).toBe(false);
    expect(keys.isTv()).toBe(false);
  });
});
