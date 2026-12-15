package app.laststream.core.repo

import app.laststream.core.model.PersonDetail

/**
 * Fiches personnes (TMDB), relayées par `/lt/tmdb/person/:id` comme le catalogue. Implémentation réelle :
 * `RealPersonSource` (core/data).
 */
interface People {
    /** Fiche complète (biographie, dates, crédits) dans la langue de l'interface. Échec : exception réseau ou `ApiException`. */
    suspend fun person(id: Int): PersonDetail
}
