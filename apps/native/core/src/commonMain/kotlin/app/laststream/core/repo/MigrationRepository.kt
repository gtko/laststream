package app.laststream.core.repo

import app.laststream.core.model.MigrationBundle
import app.laststream.core.model.MigrationCategory
import app.laststream.core.model.MigrationReport

/** Import d'une autre app sur le profil actif. */
interface MigrationRepository {
    /**
     * Bibliothèque du compte Stremio, lue directement depuis l'appareil : les identifiants ne vont qu'à Stremio, ne sont ni
     * gardés ni envoyés à Laststream, et la session est fermée aussitôt. Lève `StremioException`.
     */
    suspend fun readStremio(email: String, password: String): MigrationBundle

    /** Écrit les catégories choisies sur le profil. Relancer après une coupure ne crée pas de doublon. */
    suspend fun write(bundle: MigrationBundle, categories: Set<MigrationCategory>, onProgress: (done: Int, total: Int) -> Unit = { _, _ -> }): MigrationReport
}
