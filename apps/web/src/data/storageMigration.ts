/**
 * Anciennes clés du stockage local, d'avant la convention « laststream. », et leur nouveau nom. Les valeurs sont
 * recopiées une fois au démarrage (boot.ts) puis l'ancienne clé est effacée : rien n'est perdu pour l'utilisateur.
 */
export const RENAMED_STORAGE_KEYS: Readonly<Record<string, string>> = {
  ls_tv_boxes: 'laststream.tvBoxes',
  ls_tv_box_quality: 'laststream.tvBoxQuality',
  ls_tv_guide: 'laststream.tvGuide',
  ls_tv_playlist: 'laststream.tvPlaylist',
  ls_tv_filters: 'laststream.tvFilters',
  ls_migration_open: 'laststream.migrationOpen',
  'ls.ctxHintSeen': 'laststream.ctxHintSeen',
  'ls:social-art:v1': 'laststream.socialArt.v1',
  'lastream-party-volume': 'laststream.partyVolume',
};

/**
 * Recopie chaque ancienne clé vers son nouveau nom (sans écraser une valeur déjà présente sous le nouveau nom), puis
 * efface l'ancienne. Rend le nombre de clés migrées. Stockage indisponible (navigation privée stricte) : rien n'est fait.
 */
export function migrateLegacyStorage(storage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> = localStorage): number {
  let migrated = 0;
  try {
    for (const [legacy, current] of Object.entries(RENAMED_STORAGE_KEYS)) {
      const value = storage.getItem(legacy);
      if (value === null) continue;
      if (storage.getItem(current) === null) storage.setItem(current, value);
      storage.removeItem(legacy);
      migrated++;
    }
  } catch {
    // Stockage inaccessible : les anciennes valeurs restent où elles sont.
  }
  return migrated;
}
