// Ma liste > « À regarder plus tard » : rangée des vidéos YouTube mises de côté (vide sans vidéo, tenue à jour, abonnement
// coupé quand la rangée a quitté la page).
import { beforeEach, describe, expect, it, vi } from 'vitest';

const ch = vi.hoisted(() => ({ list: [] as { id: string }[], listeners: [] as (() => void)[], unsubs: 0 }));
vi.mock('../src/data/channels', () => ({
  getLaterVideos: () => ch.list,
  loadChannels: async () => undefined,
  onChannelsChange: (fn: () => void) => { ch.listeners.push(fn); return () => { ch.unsubs++; }; },
}));
vi.mock('../src/ui/channels/cards', () => ({ laterCardHTML: (v: { id: string }) => '<a class="later" data-id="' + v.id + '"></a>' }));

import { mountLaterVideos } from '../src/ui/channels/laterRow';

const tick = () => new Promise<void>((r) => setTimeout(r, 0));

beforeEach(() => { ch.list = []; ch.listeners = []; ch.unsubs = 0; document.body.innerHTML = ''; });

describe('rangée « Vidéos » de Ma liste', () => {
  it('vide sans vidéo, puis remplie et tenue à jour', async () => {
    const host = document.createElement('div');
    document.body.append(host);
    mountLaterVideos(host);
    expect(host.innerHTML).toBe('');
    ch.list = [{ id: 'a' }, { id: 'b' }];
    await tick();
    expect(host.querySelectorAll('.later')).toHaveLength(2);
    expect(host.querySelector('.ch-sub')!.textContent).toBe('2');
    ch.list = [{ id: 'a' }];
    ch.listeners.at(-1)!();
    expect(host.querySelectorAll('.later')).toHaveLength(1);
  });

  it('rangée retirée de la page : l’abonnement est coupé', async () => {
    const host = document.createElement('div');
    mountLaterVideos(host);
    const before = ch.unsubs;
    // Second montage : l'abonnement précédent est remplacé.
    mountLaterVideos(host);
    expect(ch.unsubs).toBe(before + 1);
    await tick();
    ch.listeners.at(-1)!();
    expect(ch.unsubs).toBe(before + 2);
  });
});
