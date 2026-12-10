// Lecture d'un lien direct de « Ma médiathèque » : la source est mise en forme comme celles des extensions et lancée
// comme un titre d'extension (clé link:…, progression à part).
import { describe, expect, it, vi } from 'vitest';

const calls = vi.hoisted(() => [] as unknown[][]);
vi.mock('../src/player/session', () => ({ playSource: (...a: unknown[]) => { calls.push(a); return 'lancé'; } }));
vi.mock('../src/player/caps', () => ({ inShell: () => false, browserCaps: () => ({}) }));

import { playLinkStream } from '../src/ui/playLink';
import type { Stream } from '../src/data/stream';

describe('lien direct', () => {
  it('lancé comme un titre d’extension, première source choisie', () => {
    const opener = document.createElement('button');
    const res = playLinkStream({ url: 'https://exemple.test/film.mp4', name: 'Lien', title: 'film.mp4' } as Stream, { id: 'abc', name: 'Mon film' }, opener);
    expect(res).toBe('lancé');
    const [request, views, chosen, op] = calls[0] as [Record<string, unknown>, unknown[], unknown, unknown];
    expect(request).toMatchObject({ type: 'movie', id: 'abc', name: 'Mon film', key: 'link:abc', addon: { key: 'link', id: 'abc' } });
    expect(views.length).toBeGreaterThan(0);
    expect(chosen).toBe(views[0]);
    expect(op).toBe(opener);
  });
});
