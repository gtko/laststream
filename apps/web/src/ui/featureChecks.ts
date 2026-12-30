import { auth } from '../data/auth';
import { unlockFeature } from '../data/features';
import type { FeatureId } from '../data/featuresCore';
import { getHideSpoilers } from '../data/prefs';
import { DEFAULT_PALETTE_ID } from '../data/palettes';
import { getSensitive } from '../data/sensitivePrefs';
import { readPalette } from '../data/theme';
import { userStore } from '../data/userStore';
import { vfWatches } from '../data/vfWatchStore';
import { getServers } from '../mediaServers/store';
import { nightStored } from '../player/nightPref';

const CHECKS: ReadonlyArray<readonly [FeatureId, () => boolean]> = [
  ['famille', () => auth.profiles.length > 1],
  ['mode-nuit', nightStored],
  ['themes', () => readPalette().id !== DEFAULT_PALETTE_ID],
  ['floutage', () => getSensitive().categories.length > 0],
  ['zero-spoiler', getHideSpoilers],
  ['plus-tard', () => userStore.getLater().length > 0],
  ['vf', () => vfWatches(userStore.currentProfile()?.id || 'default').length > 0],
  ['mediatheque', () => getServers().length > 0],
];

const holds = (fn: () => boolean): boolean => {
  try {
    return fn();
  } catch {
    return false;
  }
};

export function runFeatureChecks(silent = true): FeatureId[] {
  return CHECKS.filter(([id, fn]) => holds(fn) && unlockFeature(id, { silent })).map(([id]) => id);
}
