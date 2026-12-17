package app.laststream.core.repo

import app.laststream.core.model.TrailerStream

/**
 * Port de résolution d'une clé YouTube en flux vidéo direct lisible par le moteur natif (`libmpv`).
 * Renvoie `null` si la vidéo est indisponible ou bloquée ; l'interface passe alors à la candidate suivante.
 */
interface TrailerStreamResolver {
    suspend fun resolve(youtubeKey: String, lowEnd: Boolean = false): TrailerStream?
}

/** Implémentation vide par défaut (mode démo ou tests sans réseau). */
object NoTrailerStreamResolver : TrailerStreamResolver {
    override suspend fun resolve(youtubeKey: String, lowEnd: Boolean): TrailerStream? = null
}
