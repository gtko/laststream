import { describe, expect, it } from 'vitest';
import { sharedTtl } from '../src/lt/mdblist.js';
import { legacyRatings } from '../src/lt/meta-legacy.js';
import type { MetaBlobStore } from '../src/lt/meta.js';

const store = (body: string | undefined): MetaBlobStore =>
  ({ get: async () => (body === undefined ? undefined : { body }) }) as unknown as MetaBlobStore;

describe('notes d’une ancienne fiche (schéma 1)', () => {
  it('lit les notes d’une fiche v1', async () => {
    const ratings = { ratings: { imdb: 8.7 }, score: 87 };
    expect(await legacyRatings(store(JSON.stringify({ v: 1, ratings })), 'meta/movie/603.json')).toEqual(ratings);
  });

  it('absente, illisible ou d’une autre version : undefined', async () => {
    expect(await legacyRatings(store(undefined), 'k')).toBeUndefined();
    expect(await legacyRatings(store('{'), 'k')).toBeUndefined();
    expect(await legacyRatings(store(JSON.stringify({ v: 2, ratings: {} })), 'k')).toBeUndefined();
  });
});

describe('durée de la couche des notes calée sur le cache commun', () => {
  it('échéance restante, une minute au moins, undefined sans échéance', () => {
    expect(sharedTtl(10_000 + 3_600_000, 10_000)).toBe(3_600_000);
    expect(sharedTtl(10_000 + 5_000, 10_000)).toBe(60_000);
    expect(sharedTtl(5_000, 10_000)).toBeUndefined();
    expect(sharedTtl(undefined, 10_000)).toBeUndefined();
  });
});
