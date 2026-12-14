import type { Migration } from '../user/migrations.js';

/** Catégorie « Bêta-testeurs » du forum (campagne des 100 clés bêta), ajoutée à MIGRATIONS (migrations-later.ts). */
export const FORUM_BETA_MIGRATION: Migration = {
  version: 49,
  name: 'forum : catégorie des bêta-testeurs, juste après les annonces',
  sql: `
    -- Espace de retours des bêta-testeurs (FR et EN dans le même salon). Ouvert à tout compte connecté, comme Bugs ou Idées.
    UPDATE forum_categories SET position = position + 1 WHERE position >= 1;
    INSERT INTO forum_categories (id, name, description, icon, position, staff_only, paid_only) VALUES
      ('beta', 'Bêta-testeurs · Beta testers', 'Tes retours de bêta-testeur : ce qui marche, ce qui coince, ce qui manque. Une réponse par sujet, du développeur. · Your beta feedback: what works, what breaks, what is missing. Every topic gets an answer from the developer.', '🧪', 1, 0, 0);
  `,
};
