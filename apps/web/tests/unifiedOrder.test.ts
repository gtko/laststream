import { describe, expect, it } from 'vitest';
import { addonKey, isMediaKey, keyId, mediaKey, mergeOrder, moveKey, parseOrder, splitOrder } from '../src/sources/unifiedOrder';

describe('mergeOrder', () => {
  it('sans ordre enregistré : la médiathèque d’abord, puis les extensions', () => {
    expect(mergeOrder([], ['f'], ['x', 'y'])).toEqual(['m:f', 'a:x', 'a:y']);
  });
  it('garde l’intercalage enregistré et oublie ce qui a disparu', () => {
    expect(mergeOrder(['a:x', 'm:f', 'a:gone', 'a:y', 'm:old'], ['f'], ['x', 'y'])).toEqual(['a:x', 'm:f', 'a:y']);
  });
  it('place un nouveau serveur après le dernier serveur et une nouvelle extension en bas', () => {
    expect(mergeOrder(['m:f', 'a:x'], ['f', 'g'], ['x', 'z'])).toEqual(['m:f', 'm:g', 'a:x', 'a:z']);
    expect(mergeOrder(['a:x'], ['g'], ['x'])).toEqual(['m:g', 'a:x']);
  });
  it('remplit les places de chaque côté dans l’ordre de ce côté (réordonné ailleurs)', () => {
    expect(mergeOrder(['m:f', 'a:x', 'm:g', 'a:y'], ['g', 'f'], ['y', 'x'])).toEqual(['m:g', 'a:y', 'm:f', 'a:x']);
  });
  it('ignore les doublons de l’ordre enregistré', () => {
    expect(mergeOrder(['a:x', 'a:x'], [], ['x'])).toEqual(['a:x']);
  });
  it('chaque élément vivant apparaît une fois, et chaque côté garde son ordre (tirages)', () => {
    let seed = 7;
    const rnd = (n: number) => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };
    for (let run = 0; run < 200; run++) {
      const pool = ['a', 'b', 'c', 'd', 'e', 'f'];
      const media = pool.filter(() => rnd(2) === 0);
      const addons = pool.filter(() => rnd(2) === 0);
      const saved = Array.from({ length: rnd(10) }, () => (rnd(2) ? 'm:' : 'a:') + pool[rnd(pool.length)]);
      const out = mergeOrder(saved, media, addons);
      expect(out).toHaveLength(media.length + addons.length);
      expect(out.filter(isMediaKey).map(keyId)).toEqual(media);
      expect(out.filter((k) => !isMediaKey(k)).map(keyId)).toEqual(addons);
    }
  });
});

describe('moveKey', () => {
  const order = ['m:f', 'a:x', 'a:y'];
  it('déplace et borne', () => {
    expect(moveKey(order, 'm:f', 2)).toEqual(['a:x', 'a:y', 'm:f']);
    expect(moveKey(order, 'a:y', -5)).toEqual(['a:y', 'm:f', 'a:x']);
  });
  it('ne change rien pour une clé inconnue ou une même place', () => {
    expect(moveKey(order, 'a:z', 0)).toEqual(order);
    expect(moveKey(order, 'a:x', 1)).toEqual(order);
  });
});

describe('splitOrder', () => {
  it('sépare les côtés et repère les serveurs rangés sous une extension', () => {
    expect(splitOrder([mediaKey('f'), addonKey('x'), mediaKey('g'), addonKey('y')])).toEqual({ media: ['f', 'g'], addons: ['x', 'y'], after: ['g'] });
  });
});

describe('parseOrder', () => {
  it('relit un JSON valide et filtre le reste', () => {
    expect(parseOrder('["m:a","a:b",3,"z:c","m:"]')).toEqual(['m:a', 'a:b']);
    expect(parseOrder('{')).toEqual([]);
    expect(parseOrder(null)).toEqual([]);
    expect(parseOrder('{"a":1}')).toEqual([]);
  });
});
