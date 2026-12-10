// Démarrage du Social : une seule fois, hooks enregistrés, lecture lancée par le flux normal du lecteur (et son échec avalé).
import fs from 'node:fs';
import path from 'node:path';
import { beforeAll, describe, expect, it, vi } from 'vitest';

const played = vi.hoisted(() => [] as unknown[][]);
vi.mock('../src/player/sessionLoader', async (orig) => ({
  ...(await orig<typeof import('../src/player/sessionLoader')>()),
  playBest: vi.fn(async (...a: unknown[]) => { played.push(a); if (played.length > 1) throw new Error('aucune source'); }),
}));

beforeAll(() => {
  const html = fs.readFileSync(path.resolve(__dirname, '../index.html'), 'utf8');
  document.body.innerHTML = html.slice(html.indexOf('<body>') + 6, html.indexOf('</body>')).replace(/<script[\s\S]*?<\/script>/g, '');
  window.scrollTo = () => undefined;
});

describe('démarrage du Social', () => {
  it('branché une fois, lecture par le lecteur, échec sans erreur', async () => {
    const { bootSocial } = await import('../src/ui/socialBoot');
    const p = bootSocial();
    expect(bootSocial()).toBe(p);
    await p;
    const { launchPlayback } = await import('../src/ui/socialHooks');
    const req = { type: 'movie', id: 1, name: 'X', key: 'movie:1' };
    await launchPlayback(req, null, { startAt: 12 });
    expect(played[0]).toEqual([req, null, { startAt: 12 }]);
    await expect(launchPlayback(req)).resolves.toBeUndefined();
  });
});
