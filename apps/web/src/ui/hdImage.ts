/* Image de fond d'un aperçu en grande taille (haut de l'écran en mode TV, grande carte au survol sur ordinateur). */

/** Taille TMDB de l'image de fond : jamais l'originale (w780 sur box Android TV, w1280 ailleurs). */
export function hdSize(): string {
  return document.documentElement.dataset.tvLite ? 'w780' : 'w1280';
}

/** Même image TMDB en grande taille (les vignettes donnent du w780, flou en plein écran). */
export function hdUrl(src: string): string {
  return src.replace(/\/t\/p\/w\d+\//, '/t/p/' + hdSize() + '/');
}
