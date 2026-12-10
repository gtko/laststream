/* Classement des rangées par l'algorithme de recommandation (serveur) : l'ordre d'une rangée est remplacé par celui du
 * goût du profil, les titres rejetés (« Ne plus proposer », mauvaise note) en sortent, et les titres d'exploration sont
 * marqués pour mesurer ce qu'ils rapportent. Sans compte, ou si le serveur ne répond pas, l'ordre d'origine est gardé. */
import { markExplored, rankReco } from '../data/recoApi';

/** En dessous, classer n'apporte rien. */
const MIN_ITEMS = 3;

/** Rangée reclassée ; la même liste (même objet) si le classement est indisponible. */
export async function rankItems<T extends { key: string }>(items: T[]): Promise<T[]> {
  if (items.length < MIN_ITEMS) return items;
  const ranked = await rankReco(items.map((it) => it.key));
  if (!ranked || !ranked.length) return items;
  const byKey = new Map(items.map((it) => [it.key, it]));
  markExplored(ranked.filter((r) => r.explore).map((r) => r.item));
  return ranked.map((r) => byKey.get(r.item)).filter((it): it is T => it !== undefined);
}
