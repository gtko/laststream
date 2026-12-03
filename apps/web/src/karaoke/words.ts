/* Mots d'une réplique, dans l'ordre où ils s'affichent : balises retirées, découpe sur les espaces. La même découpe sert à
 * l'alignement et à l'affichage (un mot calé = un mot à l'écran). Pur, testé. */

/** Texte affiché d'une réplique (balises HTML et ASS retirées). */
export function cueDisplayText(text: string): string {
  return text.replace(/\{[^}]*\}/g, '').replace(/<[^>]*>/g, '');
}

export function cueWords(text: string): string[] {
  return cueDisplayText(text).split(/\s+/).filter(Boolean);
}
