// Accueil personnalisé (data/homeLayout.ts) : ordre, rangées masquées et ajoutées, points de départ, stockage par profil
// et réglage du compte.
import { beforeEach, describe, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({ putSettings: vi.fn(async () => ({ settings: {} })), getSettings: vi.fn(async () => ({ settings: {} as Record<string, unknown> })) }));
const authState = vi.hoisted(() => ({ server: false, profile: { id: 'p1' } as { id: string } | null }));
vi.mock('../src/data/userApi', () => api);
vi.mock('../src/data/auth', () => ({
  auth: { get profile() { return authState.profile; } },
  isServerMode: () => authState.server,
}));

import {
  BLOCKS, MAX_CUSTOM_ROWS, addRow, applyPreset, consumeLayoutDirty, defaultLayout, fitsSetting, fullOrder, getLayout, isBlockId, loadLayout, moveBlock,
  newRowId, normalizeLayout, onLayoutChange, parseSource, presetOf, removeRow, reorderVisible, saveLayout, serializeLayout, setHidden, visibleOrder,
  type CustomRow, type HomeLayout,
} from '../src/data/homeLayout';

const ALL = BLOCKS.map((b) => b.id) as string[];
const row = (id: string, extra: Partial<CustomRow> = {}): CustomRow => ({ id, title: 'Rangée ' + id, sub: '', src: { k: 'ai', q: 'polars' }, ...extra });

beforeEach(() => {
  localStorage.clear();
  authState.server = false;
  authState.profile = { id: 'p1' };
  api.putSettings.mockClear();
  api.getSettings.mockReset();
  consumeLayoutDirty();
});

describe('lecture', () => {
  it('par défaut : toutes les rangées de l’application dans l’ordre', () => {
    expect(fullOrder(defaultLayout())).toEqual(ALL);
    expect(isBlockId('cont')).toBe(true);
    expect(isBlockId('nope')).toBe(false);
  });

  it('nettoie une disposition illisible ou douteuse', () => {
    expect(normalizeLayout('{pas du json')).toEqual(defaultLayout());
    expect(normalizeLayout(null)).toEqual(defaultLayout());
    const l = normalizeLayout(JSON.stringify({
      order: ['ai', 'ai', 'inconnu', 'u1', 'cont'],
      hidden: ['top', 'x'],
      rows: [row('u1'), { id: 'mauvais id', title: 'x', src: { k: 'ai', q: 'x' } }, { id: 'u2', title: '', src: { k: 'ai', q: 'x' } }, { id: 'u3', title: 'x', src: { k: 'zz' } }, 'x'],
    }));
    expect(l.order).toEqual(['ai', 'u1', 'cont']);
    expect(l.hidden).toEqual(['top']);
    expect(l.rows.map((r) => r.id)).toEqual(['u1']);
  });

  it('sources : chaque type, paramètres filtrés, adresses https seulement', () => {
    expect(parseSource({ k: 'disc', t: 'tv', p: { with_genres: '18', 'BAD KEY': 'x', n: 3 } })).toEqual({ k: 'disc', t: 'tv', p: { with_genres: '18' } });
    expect(parseSource({ k: 'disc', t: 'x' })).toBeNull();
    expect(parseSource({ k: 'folder', id: 'folder-1' })).toEqual({ k: 'folder', id: 'folder-1' });
    expect(parseSource({ k: 'folder', id: '../x' })).toBeNull();
    expect(parseSource({ k: 'ai', q: '  ' })).toBeNull();
    expect(parseSource({ k: 'list', keys: ['mgr', 'tv:1396', 'zz', 4] })).toEqual({ k: 'list', keys: ['movie:603', 'tv:1396'] });
    expect(parseSource({ k: 'url', url: 'https://mdblist.com/lists/a/b' })).toEqual({ k: 'url', url: 'https://mdblist.com/lists/a/b' });
    expect(parseSource({ k: 'url', url: 'javascript:alert(1)' })).toBeNull();
    expect(parseSource('x')).toBeNull();
  });

  it('forme enregistrée : clés abrégées, aller-retour', () => {
    const l: HomeLayout = { order: ['u1'], hidden: [], rows: [row('u1', { src: { k: 'list', keys: ['movie:603', 'tv:1396'] } })] };
    const code = serializeLayout(l);
    expect(code).toContain('"mgr"');
    expect(normalizeLayout(code)).toEqual(l);
    expect(fitsSetting(l)).toBe(true);
    const big = { ...l, rows: [1, 2, 3, 4, 5].map((n) => row('u' + n, { src: { k: 'list', keys: Array.from({ length: 100 }, (_, i) => 'movie:' + (n * 1e14 + i)) } })) };
    expect(fitsSetting(big)).toBe(false);
  });
});

describe('ordre', () => {
  it('une rangée de l’application absente de l’ordre reprend sa place après sa voisine', () => {
    const l: HomeLayout = { order: ['ai', 'cont', 'top'], hidden: [], rows: [] };
    const o = fullOrder(l);
    expect(o.slice(0, 4)).toEqual(['ai', 'cont', 'pick', 'later']);
    expect(o.indexOf('ed')).toBe(o.indexOf('top') + 1);
    expect(fullOrder({ order: ['top'], hidden: [], rows: [] })[0]).toBe('cont');
  });

  it('une rangée ajoutée absente de l’ordre passe en tête ; rangées indisponibles retirées', () => {
    const l: HomeLayout = { order: ['cont'], hidden: [], rows: [row('u1')] };
    expect(fullOrder(l, ['cont', 'ai'])).toEqual(['u1', 'cont', 'ai']);
  });

  it('monter, descendre parmi les rangées visibles ; bornes sans effet', () => {
    const l = setHidden(defaultLayout(), 'later', true);
    const up = moveBlock(moveBlock(l, ALL, 'chan', -1), ALL, 'chan', -1);
    expect(visibleOrder(up).slice(0, 3)).toEqual(['chan', 'cont', 'pick']);
    expect(fullOrder(up).indexOf('later')).toBe(2);
    expect(moveBlock(l, ALL, 'cont', -1)).toBe(l);
    expect(moveBlock(l, ALL, 'lib', 1)).toBe(l);
    expect(moveBlock(l, ALL, 'nope', 1)).toBe(l);
  });

  it('glisser-déposer : les masquées gardent leur place', () => {
    const l = setHidden({ order: ['cont', 'later', 'ai'], hidden: [], rows: [] }, 'later', true);
    const next = reorderVisible(l, ['cont', 'later', 'ai'], ['ai', 'cont']);
    expect(fullOrder(next, ['cont', 'later', 'ai'])).toEqual(['ai', 'later', 'cont']);
  });

  it('masquer puis réafficher', () => {
    const l = setHidden(defaultLayout(), 'top', true);
    expect(visibleOrder(l)).not.toContain('top');
    expect(visibleOrder(setHidden(l, 'top', false))).toContain('top');
  });

  it('ajouter en haut, après « Reprendre », en bas ; plafond ; retirer', () => {
    const base = defaultLayout();
    expect(fullOrder(addRow(base, row('u1'), 'top'))[0]).toBe('u1');
    expect(fullOrder(addRow(base, row('u1'), 'after-cont')).slice(0, 2)).toEqual(['cont', 'u1']);
    expect(fullOrder(addRow(base, row('u1'), 'bottom')).at(-1)).toBe('u1');
    const once = addRow(base, row('u1'), 'top');
    expect(addRow(once, row('u1'), 'top')).toBe(once);
    let full = base;
    for (let i = 0; i < MAX_CUSTOM_ROWS; i++) full = addRow(full, row('u' + i), 'bottom');
    expect(addRow(full, row('uz'), 'top')).toBe(full);
    const gone = removeRow(setHidden(once, 'u1', true), 'u1');
    expect(gone.rows).toEqual([]);
    expect(gone.hidden).toEqual([]);
    expect(gone.order).not.toContain('u1');
    expect(newRowId(36, 0)).toBe('u10');
  });
});

describe('points de départ', () => {
  it('chaque point de départ est reconnu, les rangées ajoutées restent', () => {
    const custom = addRow(defaultLayout(), row('u1'), 'bottom');
    for (const p of ['eq', 'cine', 'series', 'family', 'mini'] as const) {
      const l = applyPreset(custom, p);
      expect(presetOf(l)).toBe(p);
      expect(visibleOrder(l)).toContain('u1');
    }
    expect(visibleOrder(applyPreset(defaultLayout(), 'mini'))).toEqual(['cont', 'later', 'ai']);
    expect(presetOf(moveBlock(defaultLayout(), ALL, 'top', -1))).toBeNull();
  });
});

describe('stockage', () => {
  it('par profil sur l’appareil ; prévient les abonnés et marque l’accueil à redessiner', async () => {
    const seen = vi.fn();
    const off = onLayoutChange(seen);
    expect(await saveLayout(setHidden(defaultLayout(), 'top', true))).toBe(true);
    expect(getLayout().hidden).toEqual(['top']);
    expect(seen).toHaveBeenCalledTimes(1);
    expect(consumeLayoutDirty()).toBe(true);
    expect(consumeLayoutDirty()).toBe(false);
    authState.profile = { id: 'p2' };
    expect(getLayout().hidden).toEqual([]);
    off();
    expect(api.putSettings).not.toHaveBeenCalled();
  });

  it('refuse une disposition trop grande pour le compte', async () => {
    const keys = (n: number) => Array.from({ length: 100 }, (_, i) => 'movie:' + (n + i));
    const big: HomeLayout = { order: [], hidden: [], rows: [1e14, 2e14, 3e14, 4e14, 5e14].map((n, i) => row('u' + i, { src: { k: 'list', keys: keys(n) } })) };
    expect(await saveLayout(big)).toBe(false);
  });

  it('mode serveur : envoyée au compte, relue si elle a changé ailleurs', async () => {
    authState.server = true;
    await saveLayout(setHidden(defaultLayout(), 'ai', true));
    expect(api.putSettings).toHaveBeenCalledWith('p1', { homeLayout: expect.stringContaining('"ai"') });
    const remote = serializeLayout(setHidden(defaultLayout(), 'lib', true));
    api.getSettings.mockResolvedValueOnce({ settings: { homeLayout: remote } });
    expect(await loadLayout()).toBe(true);
    expect(getLayout().hidden).toEqual(['lib']);
    api.getSettings.mockResolvedValueOnce({ settings: { homeLayout: remote } });
    expect(await loadLayout()).toBe(false);
    api.getSettings.mockRejectedValueOnce(new Error('hors ligne'));
    expect(await loadLayout()).toBe(false);
    authState.server = false;
    expect(await loadLayout()).toBe(false);
  });
});
