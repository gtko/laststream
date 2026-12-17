package app.laststream.ui.screens.detail

import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.ComposeUiTest
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.onAllNodesWithContentDescription
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onFirst
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performSemanticsAction
import androidx.compose.ui.test.runDesktopComposeUiTest
import app.laststream.core.demo.DemoGraph
import app.laststream.core.i18n.Strings
import app.laststream.core.model.MediaType
import app.laststream.core.model.TitleDetail
import app.laststream.core.model.TitleSummary
import app.laststream.core.model.TrailerStream
import app.laststream.core.model.TrailerVideo
import app.laststream.core.model.WatchProviderBadge
import app.laststream.core.model.WatchProvidersGroup
import app.laststream.core.repo.AppGraph
import app.laststream.core.repo.CatalogRepository
import app.laststream.core.repo.RatingsSource
import app.laststream.core.repo.TitleRatings
import app.laststream.core.repo.TrailerStreamResolver
import app.laststream.ui.design.LocalLsPerf
import app.laststream.ui.design.LsDevice
import app.laststream.ui.design.LsPerf
import app.laststream.ui.design.LsTheme
import app.laststream.ui.nav.LocalAppGraph
import app.laststream.ui.nav.LocalNavigator
import app.laststream.ui.nav.Route
import app.laststream.ui.screens.FakeNavigator
import app.laststream.ui.screens.FakePlayerEngine
import app.laststream.ui.screens.player.LocalPlayerEngineFactory
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

private class RichDetailCatalog(
    private val inner: CatalogRepository,
    private val transform: (TitleDetail) -> TitleDetail,
) : CatalogRepository by inner {
    override suspend fun detail(type: MediaType, id: String): TitleDetail = transform(inner.detail(type, id))
}

private class RichDetailGraph(
    base: DemoGraph,
    override val catalog: CatalogRepository,
    override val trailers: TrailerStreamResolver = base.trailers,
) : AppGraph by base

@OptIn(ExperimentalTestApi::class)
class DetailTauriParityUiTest {
    private fun ComposeUiTest.until(label: String, timeoutMs: Int = 6000, cond: () -> Boolean) {
        var waited = 0
        while (!cond() && waited < timeoutMs) {
            mainClock.advanceTimeBy(50)
            Thread.sleep(5)
            waited += 50
        }
        assertTrue(cond(), "condition non atteinte : $label")
    }

    private fun ComposeUiTest.hasText(text: String, substring: Boolean = false) =
        onAllNodesWithText(text, substring = substring).fetchSemanticsNodes().isNotEmpty()

    private fun ComposeUiTest.hasDesc(text: String, substring: Boolean = false) =
        onAllNodesWithContentDescription(text, substring = substring).fetchSemanticsNodes().isNotEmpty()

    @Test
    fun providersModelDeduplicatesAndRespectsGroupOrder() {
        val group = WatchProvidersGroup(
            link = "https://www.themoviedb.org/movie/457/watch",
            flatrate = listOf(
                WatchProviderBadge("Netflix", "https://img/nf.png"),
                WatchProviderBadge("Canal+", "https://img/cplus.png"),
            ),
            free = listOf(WatchProviderBadge("France TV", "https://img/ftv.png")),
            rent = listOf(
                WatchProviderBadge("Netflix", "https://img/nf.png"),
                WatchProviderBadge("Apple TV", "https://img/atv.png"),
            ),
            buy = listOf(WatchProviderBadge("Amazon Video", "https://img/amz.png")),
        )
        val ui = DetailProvidersModel.groups(group, french = true)
        assertEquals(listOf("Disponible sur", "Gratuit", "Location", "Achat"), ui.map { it.label })
        assertEquals(listOf("Netflix", "Canal+"), ui[0].badges.map { it.name })
        assertEquals(listOf("Apple TV"), ui[2].badges.map { it.name })
        assertTrue(DetailProvidersModel.groups(null, french = true).isEmpty())
    }

    @Test
    fun extrasModelFormatsThumbLangBadgeAndEyebrow() {
        assertEquals("https://i.ytimg.com/vi/abc12345/hqdefault.jpg", DetailExtrasModel.youtubeThumbUrl("abc12345"))
        assertEquals("VF", DetailExtrasModel.langBadge("fr", french = true))
        assertEquals("VOST", DetailExtrasModel.langBadge("en", french = true))
        assertEquals("EN", DetailExtrasModel.langBadge("en", french = false))
        assertEquals("Bande-annonce", DetailExtrasModel.videoEyebrow("Trailer", french = true))
        assertEquals("Extrait", DetailExtrasModel.videoEyebrow("Clip", french = true))
    }

    @Test
    fun backgroundTrailerAutoplaysMountsUnconditionallyAndTogglesMute() = runDesktopComposeUiTest(1280, 800) {
        Strings.current = Strings.forLanguage("fr")
        mainClock.autoAdvance = false
        val trailers = listOf(
            TrailerVideo(key = "bgTrail001", name = "Bande-annonce VF", type = "Trailer", lang = "fr", official = true),
        )
        val engine = FakePlayerEngine().apply {
            onLoad = { it.copy(started = false, paused = false) }
        }
        val base = DemoGraph()
        val graph = RichDetailGraph(
            base = base,
            catalog = RichDetailCatalog(base.catalog) { it.copy(trailers = trailers, trailerYoutubeKey = "bgTrail001") },
            trailers = object : TrailerStreamResolver {
                override suspend fun resolve(youtubeKey: String, lowEnd: Boolean) =
                    TrailerStream("https://cdn.example/$youtubeKey.mp4", "https://cdn.example/$youtubeKey.m4a")
            },
        )
        setContent {
            LsTheme(LsDevice.Desktop) {
                CompositionLocalProvider(
                    LocalLsPerf provides LsPerf(lite = false, reducedMotion = false),
                    LocalAppGraph provides graph,
                    LocalNavigator provides FakeNavigator(),
                    LocalPlayerEngineFactory provides { engine },
                ) {
                    DetailScreen(MediaType.Movie, "457")
                }
            }
        }
        until("detail ready") { hasDesc("Plus d’actions") }
        mainClock.advanceTimeBy(DetailTrailerPolicy.IDLE_DELAY_MS + 200L)
        until("background trailer loaded") { engine.loads.isNotEmpty() }
        assertTrue(engine.state.value.muted)

        // Passe started = true -> le bouton Muet/Son apparaît en bas à droite du bandeau.
        engine.mutableState.value = engine.mutableState.value.copy(started = true)
        until("mute button visible") { hasDesc("Activer le son") }
        onAllNodesWithContentDescription("Activer le son").onFirst().performClick()
        until("unmuted") { !engine.state.value.muted && hasDesc("Couper le son") }
        onAllNodesWithContentDescription("Couper le son").onFirst().performClick()
        until("muted again") { engine.state.value.muted && hasDesc("Activer le son") }
    }

    @Test
    fun providersTrailersCollectionAndRatingsInInfosRenderCleanly() = runDesktopComposeUiTest(1280, 900) {
        Strings.current = Strings.forLanguage("fr")
        mainClock.autoAdvance = false
        val base = DemoGraph()
        val nav = FakeNavigator()
        val trailers = listOf(
            TrailerVideo(key = "trKeyVF01", name = "Bande-annonce officielle", type = "Trailer", lang = "fr", official = true),
            TrailerVideo(key = "trKeyEN02", name = "Official Teaser", type = "Teaser", lang = "en", official = true),
        )
        val collection = listOf(
            TitleSummary(id = "457", type = MediaType.Movie, title = "Film Un", year = 2021),
            TitleSummary(id = "999", type = MediaType.Movie, title = "Film Deux", year = 2024),
        )
        val providers = WatchProvidersGroup(
            link = "https://www.themoviedb.org/movie/457/watch",
            flatrate = listOf(WatchProviderBadge("Netflix", "https://img/nf.png")),
            rent = listOf(WatchProviderBadge("Apple TV", "https://img/atv.png")),
        )
        val ratingsSource = object : RatingsSource {
            override suspend fun ratings(type: MediaType, id: String) =
                TitleRatings(imdb = 8.4, rottenTomatoes = 92.0, metacritic = 78.0)
        }
        val graph = RichDetailGraph(
            base = base,
            catalog = RichDetailCatalog(base.catalog) {
                it.copy(
                    trailers = trailers,
                    trailerYoutubeKey = "trKeyVF01",
                    collectionId = "col-1",
                    collectionName = "La Trilogie Test",
                    collection = collection,
                    providers = providers,
                )
            },
        )
        setContent {
            LsTheme(LsDevice.Desktop) {
                CompositionLocalProvider(
                    LocalLsPerf provides LsPerf(lite = true, reducedMotion = true),
                    LocalAppGraph provides graph,
                    LocalNavigator provides nav,
                    LocalRatingsSource provides ratingsSource,
                ) {
                    DetailScreen(MediaType.Movie, "457")
                }
            }
        }
        until("providers visible") { hasText("DISPONIBLE SUR") && hasDesc("Netflix") }
        assertTrue(hasText("LOCATION"))
        assertTrue(hasDesc("Apple TV"))
        assertTrue(hasText("TA NOTE"))

        // Bandes-annonces et bonus
        assertTrue(hasText("Bandes-annonces et bonus"))
        assertTrue(hasText("Bande-annonce officielle"))
        assertTrue(hasText("VF"))
        assertTrue(hasText("VOST"))

        // Saga / Collection
        assertTrue(hasText("La Trilogie Test"))
        assertTrue(hasText("Film Un"))
        assertTrue(hasText("Film Deux"))
        assertTrue(hasText("En cours"))

        // Notes externes dans Infos
        until("external ratings in Infos") { hasText("IMDb") && hasText("8,4") && hasText("Rotten Tomatoes") }

        // Cliquer sur un autre film de la saga navigue vers sa fiche.
        onAllNodesWithText("Film Deux").onFirst().performSemanticsAction(SemanticsActions.OnClick)
        until("navigated to sequel") { nav.current == Route.Detail(MediaType.Movie, "999") }
        assertFalse(hasDesc("Activer le son"))
    }
}
