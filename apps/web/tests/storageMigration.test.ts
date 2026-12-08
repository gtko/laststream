import { beforeEach, describe, expect, it } from 'vitest';
import { migrateLegacyStorage, RENAMED_STORAGE_KEYS } from '../src/data/storageMigration';

describe('migration des anciennes clés du stockage local', () => {
  beforeEach(() => localStorage.clear());

  it('chaque nouvelle clé suit la convention « laststream. »', () => {
    for (const current of Object.values(RENAMED_STORAGE_KEYS)) expect(current.startsWith('laststream.')).toBe(true);
  });

  it('recopie la valeur sous le nouveau nom puis efface l’ancienne, une seule fois', () => {
    localStorage.setItem('ls_tv_boxes', '[{"id":"box"}]');
    localStorage.setItem('lastream-party-volume', '0.4');
    expect(migrateLegacyStorage()).toBe(2);
    expect(localStorage.getItem('laststream.tvBoxes')).toBe('[{"id":"box"}]');
    expect(localStorage.getItem('laststream.partyVolume')).toBe('0.4');
    expect(localStorage.getItem('ls_tv_boxes')).toBeNull();
    expect(migrateLegacyStorage()).toBe(0);
  });

  it('n’écrase pas une valeur déjà enregistrée sous le nouveau nom', () => {
    localStorage.setItem('laststream.tvFilters', '{"q":"récent"}');
    localStorage.setItem('ls_tv_filters', '{"q":"ancien"}');
    migrateLegacyStorage();
    expect(localStorage.getItem('laststream.tvFilters')).toBe('{"q":"récent"}');
    expect(localStorage.getItem('ls_tv_filters')).toBeNull();
  });

  it('stockage inaccessible : aucune erreur', () => {
    const broken = { getItem: () => { throw new Error('refusé'); }, setItem: () => undefined, removeItem: () => undefined };
    expect(migrateLegacyStorage(broken)).toBe(0);
  });
});
