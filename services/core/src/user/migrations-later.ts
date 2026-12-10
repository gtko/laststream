import type { Migration } from './migrations.js';
import { PUSH_MIGRATION } from './push/migration.js';
import { RECO_MIGRATION } from './reco/migration.js';

/** Migrations déclarées dans le dossier de leur fonction (push, recommandations), à la suite de MIGRATIONS. */
export const LATER_MIGRATIONS: readonly Migration[] = [PUSH_MIGRATION, RECO_MIGRATION];
