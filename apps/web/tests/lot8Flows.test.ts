// Gestes de la boîte « Watch party », du partage de la bibliothèque et de la carte Stockage (migration TypeScript, lot 8).
import fs from 'node:fs';
import path from 'node:path';
import { beforeAll, describe, expect, it, vi } from 'vitest';

const sources = vi.hoisted(() => ({ playFrom: vi.fn(), requestFrom: vi.fn(() => ({ key: 'movie:1' })) }));
const lobby = vi.hoisted(() => ({ createLobbyFor: vi.fn(async () => undefined), inviteMany: vi.fn() }));
const social = vi.hoisted(() => ({ setItemVisibility: vi.fn(async () => undefined), setAllVisibility: vi.fn(async () => ({ updated: 2 })) }));
const removed = vi.hoisted(() => [] as string[]);
vi.mock('../src/ui/sources-ui', () => sources);
vi.mock('../src/ui/partylobby', () => lobby);
vi.mock('../src/ui/partyfriends', () => ({ sortedFriends: () => [] }));
vi.mock('../src/data/socialApi', async (orig) => ({ ...(await orig<typeof import('../src/data/socialApi')>()), ...social }));
vi.mock('../src/data/auth', async (orig) => {
  const actual = await orig<typeof import('../src/data/auth')>();
  return { ...actual, auth: { ...actual.auth, profile: { id: 'p1' } }, isServerMode: () => true, isKidProfile: () => false };
});
vi.mock('../src/downloads/service', () => ({
  platformAvailability: () => ({ ok: true }),
  getSpace: async () => ({ used: 1, limit: 10 }),
  persistStorage: async () => true,
  getDownloads: async () => ({ list: () => [{ id: 'a' }], remove: async (id: string) => { removed.push(id); } }),
}));
vi.mock('../src/downloads/viewModel', async (orig) => ({
  ...(await orig<typeof import('../src/downloads/viewModel')>()),
  gauge: () => ({ percent: 95, label: '9,5 Go sur 10 Go', usedLabel: '9,5 Go', level: 'warn' }),
}));
vi.mock('../src/ui/downloadBtn', () => ({
  DL_ICON: { trash: '' },
  openSheet: ({ render }: { render: (body: HTMLElement, close: () => void) => void }) => {
    const body = document.createElement('div');
    document.body.append(body);
    render(body, () => body.remove());
  },
}));

beforeAll(() => {
  const html = fs.readFileSync(path.resolve(__dirname, '../index.html'), 'utf8');
  document.body.innerHTML = html.slice(html.indexOf('<body>') + 6, html.indexOf('</body>')).replace(/<script[\s\S]*?<\/script>/g, '');
});

const settle = () => new Promise((r) => setTimeout(r, 0));
const submit = (mode: string) => {
  const form = document.querySelector('[data-wp-launch]') as HTMLFormElement;
  const btn = form.querySelector('[data-wp-mode="' + mode + '"]') as HTMLElement;
  form.dispatchEvent(new SubmitEvent('submit', { bubbles: true, cancelable: true, submitter: btn }));
};

describe('boîte « Watch party »', () => {
  it('salon d’attente : salon créé pour le titre ; tout de suite : lecture avec la visibilité choisie', async () => {
    const { openPartyDialog } = await import('../src/ui/partylaunch');
    const { partyBridge } = await import('../src/party/bridge');
    const opener = document.createElement('button');
    document.body.append(opener);
    openPartyDialog(opener, { key: 'movie:1', name: 'Dune', posterPath: '/d.jpg', type: 'movie' });
    submit('lobby');
    await settle();
    expect(lobby.createLobbyFor).toHaveBeenCalledWith({ key: 'movie:1' }, '/d.jpg', 'private', opener, []);
    openPartyDialog(opener);
    submit('direct');
    expect(sources.playFrom).toHaveBeenCalled();
    expect(partyBridge.pending).toEqual({ visibility: 'private' });
  });
});

describe('« Lancer avec … » de la feuille « Avec qui ? »', () => {
  it('amis choisis : salon privé créé tout de suite avec eux invités, sans repasser par la boîte ; sans ami : la boîte', async () => {
    const { launchWith } = await import('../src/ui/partylaunch');
    const opener = document.createElement('button');
    document.body.append(opener);
    lobby.createLobbyFor.mockClear();
    sources.requestFrom.mockReturnValueOnce({ key: 'movie:2' });
    launchWith(opener, { key: 'movie:2', name: 'Bad Day', posterPath: '/b.jpg', type: 'movie' }, ['p2', 'p3']);
    await vi.waitFor(() => expect(lobby.createLobbyFor).toHaveBeenCalledWith({ key: 'movie:2' }, '/b.jpg', 'private', opener, ['p2', 'p3']));
    expect(document.querySelector('[data-wp-launch]')).toBeNull();
    launchWith(opener, { key: 'movie:2', name: 'Bad Day', posterPath: '/b.jpg', type: 'movie' }, []);
    expect(document.querySelector('[data-wp-launch]')).not.toBeNull();
  });
});

describe('partage de la bibliothèque', () => {
  it('l’œil bascule un titre, les boutons du haut changent toute la bibliothèque', async () => {
    const { state } = await import('../src/ui/state');
    const { visButtonHTML, shareControlsHTML, visibilityOf } = await import('../src/ui/libshare');
    const detail = document.getElementById('detail') as HTMLElement;
    state.kind = 'library';
    detail.innerHTML = shareControlsHTML() + visButtonHTML('movie:5');
    (detail.querySelector('[data-libvis]') as HTMLElement).click();
    await settle();
    expect(social.setItemVisibility).toHaveBeenCalledWith(expect.any(String), 'movie', '5', 'friends');
    expect(visibilityOf('movie:5')).toBe('friends');
    expect(detail.querySelector('[data-libvis]')?.classList.contains('is-on')).toBe(true);
    (detail.querySelector('[data-libshare="private"]') as HTMLElement).click();
    await settle();
    expect(social.setAllVisibility).toHaveBeenCalledWith(expect.any(String), 'private', undefined);
    state.kind = '';
  });
});

describe('carte Stockage', () => {
  it('espace affiché, limite choisie, tout supprimer', async () => {
    const { downloadsStorageCard, applyDownloadToggle } = await import('../src/ui/settings-downloads');
    const { getDownloadSettings } = await import('../src/downloads/settings');
    const detail = document.getElementById('detail') as HTMLElement;
    detail.innerHTML = downloadsStorageCard();
    await vi.waitFor(() => expect(detail.querySelector('[data-dl-set-space]')?.textContent).toBe('9,5 Go sur 10 Go'));
    expect(detail.querySelector('[data-dl-set-bar]')?.classList.contains('is-warn')).toBe(true);
    (detail.querySelector('[data-dl-limit="1"]') as HTMLElement).click();
    expect(detail.querySelector('[data-dl-limit="1"]')?.getAttribute('aria-pressed')).toBe('true');
    applyDownloadToggle('dl-wifi', true);
    expect(getDownloadSettings().wifiOnly).toBe(true);
    (detail.querySelector('[data-dl-purge]') as HTMLElement).click();
    (document.querySelector('[data-dl-yes]') as HTMLElement).click();
    await vi.waitFor(() => expect(removed).toEqual(['a']));
  });
});
