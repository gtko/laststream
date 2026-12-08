// Ordre choisi à la main dans « Ma liste » (data/listOrder.ts) : clés abrégées, rangement, fusion d'une vue partielle,
// stockage par profil et réglage du compte.
import { beforeEach, describe, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({ putSettings: vi.fn(async () => ({ settings: {} })), getSettings: vi.fn(async () => ({ settings: {} as Record<string, unknown> })) }));
const authState = vi.hoisted(() => ({ server: false, profile: { id: 'p1' } as { id: string } | null }));
vi.mock('../src/data/userApi', () => api);
vi.mock('../src/data/auth', () => ({
  auth: { get profile() { return authState.profile; } },
  isServerMode: () => authState.server,
}));

import { applyOrder, decodeKey, decodeOrder, encodeKey, encodeOrder, getOrder, loadOrders, mergeVisible, moveItem, setOrder } from '../src/data/listOrder';

beforeEach(() => {
  localStorage.clear();
  authState.server = false;
  authState.profile = { id: 'p1' };
  api.putSettings.mockClear();
  api.getSettings.mockReset();
});

describe('clés abrégées', () => {
  it('aller-retour films, séries, identifiants non numériques', () => {
    for (const k of ['movie:603', 'tv:1396', 'movie:1', 'tv:tt0903747']) expect(decodeKey(encodeKey(k))).toBe(k);
    expect(encodeKey('movie:603')).toBe('mgr');
    expect(encodeKey('person:1')).toBe('');
    expect(encodeKey('movie:')).toBe('');
    expect(decodeKey('x12')).toBe('');
    expect(decodeKey('m')).toBe('');
    expect(decodeKey('m~')).toBe('');
    expect(decodeKey('mA!')).toBe('');
  });

  it('ordre : doublons et codes invalides ignorés, valeur coupée à la limite du serveur', () => {
    expect(decodeOrder('mgr,tgr,mgr,zz,')).toEqual(['movie:603', 'tv:603']);
    expect(decodeOrder(null)).toEqual([]);
    expect(decodeOrder('')).toEqual([]);
    expect(encodeOrder(['movie:603', 'bad', 'tv:1396'])).toBe('mgr,t12s');
    const many = Array.from({ length: 2000 }, (_, i) => 'movie:' + (100000 + i));
    const code = encodeOrder(many);
    expect(code.length).toBeLessThanOrEqual(4000);
    expect(decodeOrder(code).length).toBeGreaterThan(500);
  });
});

describe('rangement', () => {
  const it3 = [{ key: 'movie:3' }, { key: 'movie:2' }, { key: 'movie:1' }];
  it('les titres absents de l’ordre (ajouts récents) restent en tête', () => {
    expect(applyOrder(it3, ['movie:1', 'movie:3']).map((x) => x.key)).toEqual(['movie:2', 'movie:1', 'movie:3']);
    expect(applyOrder(it3, []).map((x) => x.key)).toEqual(['movie:3', 'movie:2', 'movie:1']);
  });

  it('vue partielle : les titres affichés reprennent leurs places, les autres ne bougent pas', () => {
    // Filtre « Films » : seules m1, m2, m3 sont affichées, t1 et t2 restent à leur place.
    expect(mergeVisible(['movie:1', 'tv:1', 'movie:2', 'tv:2', 'movie:3'], ['movie:3', 'movie:1', 'movie:2']))
      .toEqual(['movie:3', 'tv:1', 'movie:1', 'tv:2', 'movie:2']);
    // Titre inconnu de la base (ajouté entre-temps) : placé en tête.
    expect(mergeVisible(['movie:1'], ['movie:9', 'movie:1'])).toEqual(['movie:9', 'movie:1']);
  });

  it('déplacer un élément', () => {
    expect(moveItem(['a', 'b', 'c'], 0, 2)).toEqual(['b', 'c', 'a']);
    expect(moveItem(['a', 'b', 'c'], 2, 0)).toEqual(['c', 'a', 'b']);
  });
});

describe('stockage', () => {
  it('sans compte : gardé sur l’appareil, par profil et par liste', async () => {
    expect(getOrder('later')).toBeNull();
    await setOrder('later', ['tv:1396', 'movie:603']);
    expect(getOrder('later')).toEqual(['tv:1396', 'movie:603']);
    expect(getOrder('library')).toBeNull();
    expect(api.putSettings).not.toHaveBeenCalled();
    authState.profile = { id: 'p2' };
    expect(getOrder('later')).toBeNull();
    expect(await loadOrders()).toBe(false);
  });

  it('avec compte : écrit dans les réglages du profil, relu depuis un autre appareil', async () => {
    authState.server = true;
    await setOrder('library', ['movie:603']);
    expect(api.putSettings).toHaveBeenCalledWith('p1', { 'listOrder.library': 'mgr' });
    api.getSettings.mockResolvedValueOnce({ settings: { 'listOrder.library': 'mgr', 'listOrder.later': 't12s,mgr', other: 1 } });
    expect(await loadOrders()).toBe(true);
    expect(getOrder('later')).toEqual(['tv:1396', 'movie:603']);
    api.getSettings.mockResolvedValueOnce({ settings: { 'listOrder.later': 't12s,mgr' } });
    expect(await loadOrders()).toBe(false); // rien de neuf
  });

  it('compte injoignable ou profil changé pendant la lecture : rien ne change', async () => {
    authState.server = true;
    api.getSettings.mockRejectedValueOnce(new Error('réseau'));
    expect(await loadOrders()).toBe(false);
    api.getSettings.mockImplementationOnce(async () => { authState.profile = { id: 'p9' }; return { settings: { 'listOrder.later': 'mgr' } }; });
    expect(await loadOrders()).toBe(false);
    expect(getOrder('later')).toBeNull();
  });

  it('stockage indisponible : pas d’erreur', async () => {
    const get = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('bloqué'); });
    const set = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('bloqué'); });
    expect(getOrder('later')).toBeNull();
    await expect(setOrder('later', ['movie:603'])).resolves.toBeUndefined();
    authState.server = true;
    api.getSettings.mockResolvedValueOnce({ settings: { 'listOrder.later': 'mgr' } });
    expect(await loadOrders()).toBe(true);
    get.mockRestore();
    set.mockRestore();
  });
});
