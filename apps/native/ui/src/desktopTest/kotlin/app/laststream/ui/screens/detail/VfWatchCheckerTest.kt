package app.laststream.ui.screens.detail

import app.laststream.core.api.ApiException
import app.laststream.core.model.Episode
import app.laststream.core.model.PlayRequest
import app.laststream.core.model.StreamSource
import app.laststream.core.repo.AppGraph
import app.laststream.core.repo.CatalogRepository
import app.laststream.core.repo.SourceRepository
import app.laststream.core.settings.InMemorySettings
import app.laststream.ui.screens.ScreenGraph
import kotlinx.coroutines.runBlocking
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

/** Alerte « Prévenir quand la VF sort » : recherche dans les copies, épisode suivant, cadence. */
class VfWatchCheckerTest {
    private val base = ScreenGraph(null)
    private val store = InMemorySettings()
    private var found: () -> List<StreamSource> = { emptyList() }
    private val seasons = mapOf(1 to listOf(1, 2), 2 to listOf(1))
    private var asked = 0
    private val graph = object : AppGraph by base {
        override val settings = store
        override val catalog = object : CatalogRepository by base.catalog {
            override suspend fun episodes(seriesId: String, season: Int) =
                seasons[season].orEmpty().map { Episode(season, it, "Épisode $it", airDate = if (season == 1) "2026-01-0$it" else "2027-01-01") }
        }
        override val sources = object : SourceRepository {
            override suspend fun streams(request: PlayRequest): List<StreamSource> {
                asked++
                return found()
            }
        }
    }
    private var clock = 1_790_000_000_000L // septembre 2026

    private fun copy(name: String) = StreamSource("s", name, "https://x/s", "Addon")
    private fun run() = runBlocking { VfWatchChecker(graph) { clock }.run() }

    @Test
    fun vfTrouveePasseALEpisodeSuivantPuisALaSaisonSuivante() {
        val entry = VfWatchEntry("42", "Série", 1, 1)
        VfWatchStore.save(store, entry)
        found = { listOf(copy("Serie.S01.VFF.1080p")) }
        assertEquals(listOf(entry), run())
        assertEquals(entry.copy(episode = 2), VfWatchStore.load(store, "42"))
        run()
        assertEquals(entry.copy(season = 2, episode = 1), VfWatchStore.load(store, "42"))
        // Pas encore diffusé : aucune recherche de copie.
        val before = asked
        assertEquals(emptyList(), run())
        assertEquals(before, asked)
    }

    @Test
    fun unSeulEpisodeDemandeEstRetireUneFoisTrouve() {
        VfWatchStore.save(store, VfWatchEntry("42", "Série", 1, 1, wholeSeries = false))
        found = { listOf(copy("Serie.MULTi.1080p")) }
        assertEquals(1, run().size)
        assertNull(VfWatchStore.load(store, "42"))
        assertEquals(emptyList(), VfWatchStore.all(store))
    }

    @Test
    fun rienTrouveAttendDouzeHeuresEtUnePanneNeComptePas() {
        VfWatchStore.save(store, VfWatchEntry("42", "Série", 1, 1))
        found = { throw ApiException(ApiException.NETWORK) }
        assertEquals(emptyList(), run())
        found = { listOf(copy("Serie.VOSTFR.1080p")) }
        run()
        assertEquals(2, asked)
        run()
        assertEquals(2, asked)
        clock += VfWatchChecker.CHECK_EVERY_MS
        run()
        assertEquals(3, asked)
    }

    @Test
    fun alerteRetireePendantLaRecherche() {
        VfWatchStore.save(store, VfWatchEntry("42", "Série", 1, 1))
        found = {
            VfWatchStore.remove(store, "42")
            listOf(copy("Serie.VFF.1080p"))
        }
        assertEquals(emptyList(), run())
        assertNull(VfWatchStore.load(store, "42"))
    }

    @Test
    fun doublageLuDansLeNomDeLaCopie() {
        assertTrue(VfWatchChecker.isDub(copy("Show.SPANISH.1080p"), "es"))
        assertTrue(VfWatchChecker.isDub(copy("Show.German.DL.1080p"), "de"))
        assertTrue(VfWatchChecker.isDub(copy("Show.iTA.1080p"), "it"))
        assertFalse(VfWatchChecker.isDub(copy("Show.MULTi-Subs.1080p"), "fr"))
        assertFalse(VfWatchChecker.isDub(copy("Show.1080p"), "it"))
    }
}
