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
