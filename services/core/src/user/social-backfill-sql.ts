// Requêtes de reprise des données sociales vers les profils, utilisées par la migration du social par profil (migrations.ts).

/** Début de requête commun : profil principal de chaque compte (premier profil non enfant créé, pid déjà attribué). */
const PRINCIPAL_CTE = `
  WITH principal AS (
    SELECT a.id AS account_id,
      (SELECT p.pid FROM profiles p WHERE p.account_id = a.id AND p.is_kid = 0 ORDER BY p.created_at, p.id LIMIT 1) AS pid
    FROM accounts a
  )`;

/**
 * Reprise des données sociales vers les profils (après l'attribution des identités) : les amitiés compte↔compte
 * deviennent des amitiés entre profils principaux, la présence existante est rattachée au profil principal. Les
 * anciennes tables restent en place pour les routes de compatibilité. Horodatages : ms epoch (ISO 8601 UTC → julianday).
 */
export const PROFILE_SOCIAL_BACKFILL_SQL = `
  ${PRINCIPAL_CTE}
  INSERT INTO profile_friendships (low_pid, high_pid, requested_by, status, created_at)
  SELECT CASE WHEN lo.pid < hi.pid THEN lo.pid ELSE hi.pid END,
         CASE WHEN lo.pid < hi.pid THEN hi.pid ELSE lo.pid END,
         CASE WHEN f.requested_by = f.low_id THEN lo.pid ELSE hi.pid END,
         f.status,
         CAST(ROUND((julianday(f.created_at) - 2440587.5) * 86400000) AS INTEGER)
  FROM friendships f
  JOIN principal lo ON lo.account_id = f.low_id
  JOIN principal hi ON hi.account_id = f.high_id
  WHERE lo.pid IS NOT NULL AND hi.pid IS NOT NULL;

  ${PRINCIPAL_CTE}
  INSERT INTO profile_presence (profile_pid, status, watching, updated_at)
  SELECT pr.pid,
         CASE WHEN s.invisible = 1 THEN 'invisible' ELSE 'online' END,
         NULL,
         CAST(ROUND((julianday(s.seen_at) - 2440587.5) * 86400000) AS INTEGER)
  FROM presence s
  JOIN principal pr ON pr.account_id = s.account_id
  WHERE pr.pid IS NOT NULL;
`;
