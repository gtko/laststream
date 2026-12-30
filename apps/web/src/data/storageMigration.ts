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
  }
  return migrated;
}
