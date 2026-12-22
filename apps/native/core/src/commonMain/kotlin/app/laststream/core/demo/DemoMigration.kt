package app.laststream.core.demo

import app.laststream.core.data.MigrationWriter
import app.laststream.core.model.MigrationBundle
import app.laststream.core.model.MigrationCategory
import app.laststream.core.model.MigrationReport
import app.laststream.core.model.MigrationReaders
import app.laststream.core.model.MigrationSource
import app.laststream.core.model.PlayRequest
import app.laststream.core.model.StremioException
import app.laststream.core.model.StremioFailure
import app.laststream.core.model.TitleSummary
import app.laststream.core.repo.LibraryRepository
import app.laststream.core.repo.MigrationRepository
import app.laststream.core.repo.WatchedRepository

/** Import hors ligne : un compte Stremio factice, écrit pour de vrai dans la démo. */
class DemoMigration(private val library: LibraryRepository, watched: WatchedRepository, private val titles: List<TitleSummary>) : MigrationRepository {
    private val writer = MigrationWriter(
        library, watched,
        resolve = { type, ref, title -> titles.find { it.id == ref.tmdb?.toString() } ?: ref.tmdb?.let { TitleSummary(it.toString(), type, title) } },
        videos = { emptyList() },
        saveProgress = { title, ep, position, duration ->
            library.saveProgress(PlayRequest(title, ep?.season, ep?.episode), position.toDouble(), duration.toDouble())
        },
    )

    override suspend fun readStremio(email: String, password: String): MigrationBundle {
        if (email.isBlank() || password.isBlank()) throw StremioException(StremioFailure.Credentials)
        return MigrationReaders.parse(MigrationSource.Stremio, LIBRARY)
    }

    override suspend fun write(bundle: MigrationBundle, categories: Set<MigrationCategory>, onProgress: (Int, Int) -> Unit): MigrationReport =
        writer.write(bundle, categories, onProgress)

    private companion object {
        const val LIBRARY = """[
            {"_id":"tmdb:133701","name":"Tears of Steel","type":"movie","state":{"timesWatched":1}},
            {"_id":"tmdb:457","name":"Elephants Dream","type":"movie","state":{"timeOffset":120000,"duration":654000}},
            {"_id":"yt:UC1","name":"Chaîne","type":"channel","state":{}}]"""
    }
}
