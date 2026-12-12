// Générique de fin : l'épisode suivant est préparé (prelaunch) une seule fois par épisode, jamais pour un titre d'addon.
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';

const prelaunch = vi.fn(async () => null);
vi.mock('../src/player/prelaunch', () => ({ prelaunch }));
const indexHtml = fs.readFileSync(path.resolve(__dirname, '../index.html'), 'utf8');
document.body.innerHTML = indexHtml.slice(indexHtml.indexOf('<body>') + 6, indexHtml.indexOf('</body>')).replace(/<script[\s\S]*?<\/script>/g, '');
const { prelaunchNext } = await import('../src/player/sessionTick');

describe('prelaunchNext', () => {
  it('prépare l’épisode suivant une fois, avec son identifiant de flux et la fiche', () => {
    const p = { req: { type: 'tv', id: '7', key: 'tv:7', name: 'S', season: 1, episode: 4 }, imdb: 'tt7', model: { key: 'tv:7' } } as never;
    prelaunchNext(p, { season: 1, episode: 5 }, { streamId: 'tt7:1:5' });
    prelaunchNext(p, { season: 1, episode: 5 }, null);
    expect(prelaunch).toHaveBeenCalledTimes(1);
    expect(prelaunch).toHaveBeenCalledWith(expect.objectContaining({ season: 1, episode: 5, imdb: 'tt7', streamId: 'tt7:1:5', model: { key: 'tv:7' } }));
    prelaunchNext(p, { season: 2, episode: 1 });
    expect(prelaunch).toHaveBeenLastCalledWith(expect.objectContaining({ season: 2, episode: 1, streamId: null }));
  });

  it('titre d’addon : rien', () => {
    prelaunch.mockClear();
    prelaunchNext({ req: { key: 'a' }, addon: { base: 'x' } } as never, { season: 1, episode: 2 });
    expect(prelaunch).not.toHaveBeenCalled();
  });
});
