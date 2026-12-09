// Marques « Vu » des cartes vidéo (ui/channels/seenMarks.ts) : pastille, barre des vidéos entamées, bouton coche,
// mise à jour des cartes affichées, import de l'historique.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const dom = vi.hoisted(() => ({ toast: vi.fn(), toastError: vi.fn() }));
vi.mock('../src/ui/dom.js', () => dom);

import { followChannel, resetChannelsForTests } from '../src/data/channels';
import { saveVideoResume } from '../src/data/videoResume';
import { isVideoSeen, resetSeenForTests, seenVideos, setVideoSeen } from '../src/data/videoSeen';
import { videoCardHTML } from '../src/ui/channels/cards.js';
import { importWatchHistory, paintSeen, seenButtonHTML, seenThumbHTML, toggleSeen, watchedPct } from '../src/ui/channels/seenMarks';

const A = 'dQw4w9WgXcQ';
const B = 'abcdefghijk';
const UC = 'UCsXVk37bltHxD1rDPwtNM8Q';
const video = (id: string, published = new Date().toISOString()) => ({ id, title: 'T', channel: 'C', published, thumb: 'https://i.ytimg.com/x.jpg' });
const flush = async (): Promise<void> => { for (let i = 0; i < 5; i++) await Promise.resolve(); };

beforeEach(() => {
  localStorage.clear();
  resetSeenForTests();
  resetChannelsForTests();
  dom.toast.mockClear();
  dom.toastError.mockClear();
});
afterEach(() => { document.body.textContent = ''; });

describe('carte vidéo', () => {
  it('pas vue : « Nouveau », bouton coche non pressé, pas de barre', () => {
    const html = videoCardHTML(video(A));
    expect(html).toContain('is-new');
    expect(html).not.toContain('is-seen');
    expect(html).toContain('data-ch-seen="' + A + '" aria-pressed="false"');
    expect(watchedPct(A)).toBe(0);
  });

  it('entamée : barre de progression', () => {
    saveVideoResume({ id: A, t: 'T', c: 'C', pos: 150, dur: 600 });
    expect(watchedPct(A)).toBe(25);
    expect(seenThumbHTML(A)).toContain('width:25%');
  });

  it('vue : pastille « VU », plus de « Nouveau »', async () => {
    await setVideoSeen(A, true);
    const html = videoCardHTML(video(A));
    expect(html).toContain('ch-card is-seen');
    expect(html).toContain('ch-badge is-seen');
    expect(html).not.toContain('is-new');
    expect(seenButtonHTML(A)).toContain('aria-pressed="true"');
  });
});

describe('cartes affichées', () => {
  it('le bouton coche bascule et repeint toutes les cartes de la vidéo', async () => {
    document.body.innerHTML = '<div id="r">' + videoCardHTML(video(A)) + videoCardHTML(video(A)) + videoCardHTML(video(B)) + '</div>';
    document.querySelector<HTMLElement>('[data-ch-seen="' + A + '"]')?.click();
    await flush();
    expect(isVideoSeen(A)).toBe(true);
    expect(dom.toast).toHaveBeenCalledWith('Marquée comme vue');
    const cards = [...document.querySelectorAll('[data-ch-video="' + A + '"]')];
    expect(cards.every((c) => c.classList.contains('is-seen') && c.querySelector('.ch-badge.is-seen'))).toBe(true);
    expect(cards.every((c) => c.querySelector('.is-new')?.hasAttribute('hidden'))).toBe(true);
    expect(document.querySelector('[data-ch-video="' + B + '"]')?.classList.contains('is-seen')).toBe(false);
    expect(await toggleSeen(A)).toBe(false);
    expect(document.querySelector('[data-ch-seen="' + A + '"]')?.getAttribute('aria-pressed')).toBe('false');
  });

  it('une vidéo entamée ailleurs : la barre apparaît', () => {
    document.body.innerHTML = videoCardHTML(video(A));
    saveVideoResume({ id: A, t: 'T', c: 'C', pos: 300, dur: 600 });
    paintSeen();
    expect(document.querySelector<HTMLElement>('.ch-prog > span')?.style.width).toBe('50%');
  });
});

describe('import de l historique', () => {
  const file = (rows: unknown[]): Blob => new Blob([JSON.stringify(rows)]);

  it('coche les vidéos, celles des chaînes suivies d abord', async () => {
    await followChannel({ p: 'yt', id: UC, n: 'C' });
    const r = await importWatchHistory(file([
      { header: 'YouTube', titleUrl: 'https://www.youtube.com/watch?v=' + B },
      { header: 'YouTube', titleUrl: 'https://www.youtube.com/watch?v=' + A, subtitles: [{ url: 'https://www.youtube.com/channel/' + UC }] },
    ]));
    expect(r).toEqual({ msg: '2 vidéos marquées comme vues.', err: false });
    expect(seenVideos()).toEqual([A, B]);
  });

  it('fichier sans vidéo : message d erreur', async () => {
    expect(await importWatchHistory(file([]))).toEqual({ msg: 'Aucune vidéo YouTube trouvée dans ce fichier.', err: true });
  });

  it('fichier illisible : message d erreur', async () => {
    const broken = { text: () => Promise.reject(new Error('lecture')) } as unknown as Blob;
    expect(await importWatchHistory(broken)).toEqual({ msg: 'Impossible de lire ce fichier.', err: true });
    expect(dom.toastError).toHaveBeenCalled();
  });
});
