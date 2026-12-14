import type { Migration } from './migrations.js';
import { FORUM_BETA_MIGRATION } from '../forum/migration.js';
import { DEVICE_LOGIN_MIGRATION } from './device-login/migration.js';
import { PUSH_MIGRATION } from './push/migration.js';
import { RECO_MIGRATION } from './reco/migration.js';

/** Migrations déclarées dans le dossier de leur fonction (push, recommandations, connexion par QR code, forum bêta), à la suite de MIGRATIONS. */
export const LATER_MIGRATIONS: readonly Migration[] = [PUSH_MIGRATION, RECO_MIGRATION, DEVICE_LOGIN_MIGRATION, FORUM_BETA_MIGRATION];
