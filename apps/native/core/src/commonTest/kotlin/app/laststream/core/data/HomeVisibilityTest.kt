package app.laststream.core.data

import app.laststream.core.demo.DemoWatchedRepository
import app.laststream.core.model.MediaType
import app.laststream.core.model.TitleFacts
import app.laststream.core.model.TitleSummary
import app.laststream.core.repo.WatchedRepository
import app.laststream.core.settings.InMemorySettings
import kotlinx.coroutines.test.runTest
import kotlin.test.Test
import kotlin.test.assertFalse
import kotlin.test.assertTrue

class HomeVisibilityTest {
    private val film = TitleSummary("1", MediaType.Movie, "Film", facts = TitleFacts(listOf(27), "en"))
    private val anime = TitleSummary("2", MediaType.Series, "Anime", facts = TitleFacts(listOf(16), "ja", listOf("JP")))
    private val soap = TitleSummary("3", MediaType.Series, "Novela", facts = TitleFacts(listOf(10766), "es"))
    private val unknown = TitleSummary("4", MediaType.Movie, "Inconnu")

    @Test
    fun titresMasquesFilmsVusEtGenresExclus() = runTest {
        val watched = DemoWatchedRepository()
        val settings = InMemorySettings(mapOf("${HomeVisibility.GENRES_KEY}.p1" to "27, anime,telenovela"))
        fun of(pid: String?, owned: ((TitleSummary) -> Boolean)? = null) = HomeVisibility(settings, watched, { pid }) { owned }
        val p1 = of("p1").current()
        assertFalse(p1(film) || p1(anime) || p1(soap))
        assertTrue(p1(unknown), "genres inconnus : jamais exclu")
        val other = of("p2").current()
        assertTrue(other(film) && other(anime) && other(soap))

        watched.setHidden(anime, hidden = true)
        watched.setWatched(MediaType.Movie, "1", watched = true)
        val after = of("p2").current()
        assertFalse(after(film) || after(anime))
        assertTrue(after(soap))
        assertFalse(of(null) { it.id == "4" }.current()(soap))
    }

    @Test
    fun unePanneNeVidePasLAccueil() = runTest {
        val broken = object : WatchedRepository by DemoWatchedRepository() {
            override suspend fun hidden(): List<TitleSummary> = error("panne")
        }
        assertTrue(HomeVisibility(InMemorySettings(), broken, { "p1" }, { null }).current()(film))
    }
}
