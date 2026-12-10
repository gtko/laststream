import { afterEach, describe, expect, it } from 'vitest';
import { hiddenTvSources, setTvSourceShown, withoutHiddenSources } from '../src/data/tvHiddenSources';
import { rankChannels } from '../src/data/tvRank';

afterEach(() => localStorage.removeItem('laststream.tvHiddenSources'));

describe('chaînes gratuites masquées', () => {
  it('rien de masqué par défaut ; masquer puis remontrer', () => {
    expect(hiddenTvSources().size).toBe(0);
    setTvSourceShown('pluto', false);
    expect([...hiddenTvSources()]).toEqual(['pluto']);
    setTvSourceShown('pluto', true);
    expect(hiddenTvSources().size).toBe(0);
  });
  it('ignore un stockage illisible ou inconnu', () => {
    localStorage.setItem('laststream.tvHiddenSources', '{');
    expect(hiddenTvSources().size).toBe(0);
    localStorage.setItem('laststream.tvHiddenSources', '["autre","samsung"]');
    expect([...hiddenTvSources()]).toEqual(['samsung']);
  });
  it('retire les chaînes des sources masquées, y compris au classement', () => {
    const list = [{ name: 'A', source: 'pluto' }, { name: 'B', source: 'samsung' }, { name: 'C', source: 'freetv' }];
    expect(withoutHiddenSources(list, new Set())).toHaveLength(3);
    setTvSourceShown('samsung', false);
    expect(withoutHiddenSources(list).map((c) => c.name)).toEqual(['A', 'C']);
    expect(rankChannels(list, 'FR').map((c) => c.name)).not.toContain('B');
  });
});

describe('listes GitHub (Free-TV, iptv-org) masquées', () => {
  const ch = (name: string, source: string, alternatives: Array<{ url: string; source: string; direct?: boolean; reliability?: string }> = []) =>
    ({ name, source, url: 'https://' + name + '/main.m3u8', fast: false, flaky: false, direct: true, alternatives });
  it('accepte freetv et iptvorg dans le réglage', () => {
    setTvSourceShown('freetv', false);
    setTvSourceShown('iptvorg', false);
    expect([...hiddenTvSources()].sort()).toEqual(['freetv', 'iptvorg']);
  });
  it('garde une chaîne fournie par une autre liste, avec ce flux en principal', () => {
    const list = [ch('A', 'freetv', [{ url: 'https://a/io.m3u8', source: 'iptvorg', reliability: 'low' }])];
    const [a] = withoutHiddenSources(list, new Set(['freetv']));
    expect(a).toMatchObject({ source: 'iptvorg', url: 'https://a/io.m3u8', flaky: true, alternatives: [] });
    expect(a?.direct).toBeUndefined();
    expect(list[0]?.source).toBe('freetv'); // liste d'origine intacte
  });
  it('retire une chaîne sans autre flux, et les flux secondaires masqués', () => {
    const list = [ch('A', 'iptvorg'), ch('B', 'freetv', [{ url: 'https://b/io.m3u8', source: 'iptvorg' }]), ch('C', 'samsung', [{ url: 'https://c/p.m3u8', source: 'pluto' }])];
    const out = withoutHiddenSources(list, new Set(['iptvorg', 'pluto']));
    expect(out.map((c) => c.name)).toEqual(['B', 'C']);
    expect(out[0]?.alternatives).toEqual([]);
    expect(out[1]?.alternatives).toEqual([]);
    expect(withoutHiddenSources([ch('D', 'pluto', [{ url: 'https://d/s', source: 'samsung' }])], new Set(['pluto']))[0]).toMatchObject({ source: 'samsung', fast: true });
  });
  it('une chaîne sans flux masqué reste la même', () => {
    const c = ch('E', 'freetv');
    expect(withoutHiddenSources([c], new Set(['iptvorg']))[0]).toBe(c);
  });
});
