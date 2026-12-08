// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { lookupWord } from '../src/karaoke/dict';

const KEY = 'laststream.dict.v1';

describe('karaoké : cache du Wiktionnaire', () => {
  afterEach(() => { vi.unstubAllGlobals(); localStorage.clear(); });

  it('garde 400 mots au plus, les plus anciens partent', async () => {
    const now = Date.now();
    const old: Record<string, { at: number; e: null }> = {};
    for (let i = 0; i < 400; i++) old[`en|en|mot${i}`] = { at: now - 1000 + i, e: null };
    localStorage.setItem(KEY, JSON.stringify(old));
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 404 })));
    expect(await lookupWord('inconnu', 'en', 'en')).toBeNull();
    const cache = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Record<string, unknown>;
    expect(Object.keys(cache).length).toBe(400);
    expect(cache['en|en|mot0']).toBeUndefined();
    expect(cache['en|en|inconnu']).toBeDefined();
  });
});
