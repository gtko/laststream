package app.laststream.ui.screens.home

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.platform.UriHandler
import androidx.compose.ui.test.ComposeUiTest
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.onAllNodesWithContentDescription
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onFirst
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.runDesktopComposeUiTest
import app.laststream.core.demo.DemoGraph
import app.laststream.core.i18n.Strings
import app.laststream.core.model.DownloadItem
import app.laststream.core.model.DownloadState
import app.laststream.core.model.MediaType
import app.laststream.core.model.PlayRequest
import app.laststream.core.model.TitleSummary
import app.laststream.core.model.TrailerStream
import app.laststream.core.repo.AppGraph
import app.laststream.core.repo.CatalogRepository
import app.laststream.core.repo.DownloadsRepository
import app.laststream.core.repo.Settings
import app.laststream.core.repo.TrailerStreamResolver
import app.laststream.player.PlayerEvent
import app.laststream.ui.design.Hero
import app.laststream.ui.design.HeroButtons
import app.laststream.ui.design.HeroSlide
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
import app.laststream.ui.shell.CatalogCache
import app.laststream.ui.shell.LocalCatalogCache
import app.laststream.ui.shell.rememberFocusMemory
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

private class InMemorySettings : Settings {
    private val data = mutableMapOf<String, String>()
    override fun get(key: String): String? = data[key]
    override fun set(key: String, value: String?) {
        if (value == null) data.remove(key) else data[key] = value
    }
}

@OptIn(ExperimentalTestApi::class)
class HeroVideoAndBannersTest {
    private val sampleMovie = TitleSummary("42", MediaType.Movie, "Interstellar", year = 2014, rating = 8.7)
    private val sampleSeries = TitleSummary("99", MediaType.Series, "Dark", year = 2017, rating = 8.8)

    private fun ComposeUiTest.settle(ms: Long = 300) {
        repeat((ms / 50).toInt().coerceAtLeast(1)) {
            mainClock.advanceTimeBy(50)
            Thread.sleep(5)
        }
    }

    private fun ComposeUiTest.hasText(text: String) =
        onAllNodesWithText(text, substring = true).fetchSemanticsNodes().isNotEmpty()

    @Test
    fun heroVideoPolicyRespectsReducedMotionLitePrefsKidAndVisibility() {
        assertFalse(HeroVideoPolicy.isEnabledByPrefs("0", ambientOn = true, kidProfile = false))
        assertFalse(HeroVideoPolicy.isEnabledByPrefs("off", ambientOn = true, kidProfile = false))
        assertFalse(HeroVideoPolicy.isEnabledByPrefs("false", ambientOn = true, kidProfile = false))
        assertTrue(HeroVideoPolicy.isEnabledByPrefs("1", ambientOn = false, kidProfile = true))
        assertTrue(HeroVideoPolicy.isEnabledByPrefs("on", ambientOn = false, kidProfile = true))
        assertTrue(HeroVideoPolicy.isEnabledByPrefs("", ambientOn = true, kidProfile = false))
        assertFalse(HeroVideoPolicy.isEnabledByPrefs("", ambientOn = true, kidProfile = true))
        assertFalse(HeroVideoPolicy.isEnabledByPrefs("", ambientOn = false, kidProfile = false))

        assertTrue(HeroVideoPolicy.shouldAutoplay(HeroAutoplayContext(trailerKey = "abc123")))
        assertFalse(HeroVideoPolicy.shouldAutoplay(HeroAutoplayContext(trailerKey = null)))
        assertFalse(HeroVideoPolicy.shouldAutoplay(HeroAutoplayContext(trailerKey = "  ")))
        assertFalse(HeroVideoPolicy.shouldAutoplay(HeroAutoplayContext(trailerKey = "abc", reducedMotion = true)))
        assertFalse(HeroVideoPolicy.shouldAutoplay(HeroAutoplayContext(trailerKey = "abc", liteMode = true)))
        assertFalse(HeroVideoPolicy.shouldAutoplay(HeroAutoplayContext(trailerKey = "abc", heroInView = false)))
        assertFalse(HeroVideoPolicy.shouldAutoplay(HeroAutoplayContext(trailerKey = "abc", overlayOpen = true)))

        assertFalse(HeroVideoPolicy.shouldPause(heroInView = true, overlayOpen = false))
        assertTrue(HeroVideoPolicy.shouldPause(heroInView = false, overlayOpen = false))
        assertTrue(HeroVideoPolicy.shouldPause(heroInView = true, overlayOpen = true))
    }

    @Test
    fun bannerStoreDismissesCapsAt50AndSnoozesUpdates() {
        val settings = InMemorySettings()
        val store = HomeBannerStore(settings)
        val a1 = HomeAnnouncement("a1", "Maintenance", "Ce soir à 23h", AnnouncementLevel.Warning)
        val a2 = HomeAnnouncement("a2", "Nouveauté", "Mode hors-ligne actif", AnnouncementLevel.Info)

        assertEquals(a1, store.pickAnnouncement(listOf(a1, a2)))
        store.dismissAnnouncement("a1")
        assertEquals(a2, store.pickAnnouncement(listOf(a1, a2)))
        store.dismissAnnouncement("a2")
        assertNull(store.pickAnnouncement(listOf(a1, a2)))

        // Cap à 50 entrées mémorisées
        repeat(60) { i -> store.dismissAnnouncement("id-$i") }
        assertEquals(HomeBannerStore.MAX_DISMISSED, store.readDismissedAnnouncements().size)

        val upd = AppUpdateNotice("2.4.0", notes = "Correctifs", sizeLabel = "48 Mo", downloadUrl = "https://laststream.app/dl")
        assertEquals(upd, store.activeUpdate(upd))
        store.snoozeUpdate("2.4.0")
        assertNull(store.activeUpdate(upd))
        assertEquals(upd.copy(version = "2.5.0"), store.activeUpdate(upd.copy(version = "2.5.0")))

        settings.set(HomeBannerStore.ANNOUNCEMENTS_KEY, HomeBannerStore.encodeAnnouncements(listOf(a1)))
        settings.set(HomeBannerStore.UPDATE_NOTICE_KEY, HomeBannerStore.encodeUpdate(upd))
        assertEquals(listOf(a1), store.readStoredAnnouncements())
        assertEquals(upd, store.readStoredUpdate())

        settings.set(HomeBannerStore.DISMISSED_KEY, "{bad")
        assertTrue(store.readDismissedAnnouncements().isEmpty())
    }

    @Test
    fun offlineHomeLogicFiltersCompletedDownloadsAndMapsPlayRequest() {
        val items = listOf(
            DownloadItem("movie:42", sampleMovie, state = DownloadState.Done),
            DownloadItem("tv:99:1:2", sampleSeries, season = 1, episode = 2, state = DownloadState.Done),
            DownloadItem("movie:77", sampleMovie.copy(id = "77"), state = DownloadState.Running),
        )
        val entries = OfflineHomeLogic.completedEntries(items)
        assertEquals(2, entries.size)
        assertNull(entries[0].caption)
        assertEquals("S1 · É2", entries[1].caption)
        assertEquals(PlayRequest(sampleSeries, season = 1, episode = 2, startSec = 0.0), entries[1].toPlayRequest())

        assertEquals(setOf("movie:42", "tv:99"), OfflineHomeLogic.offlineTitleKeys(items))
        val row = OfflineHomeLogic.offlineRow(items, "Téléchargés")
        assertEquals(2, row?.items?.size)
        assertNull(OfflineHomeLogic.offlineRow(emptyList(), "Téléchargés"))
    }

    @Test
    fun heroBackgroundVideoResolvesPlaysMutedTogglesSoundAndPausesOutOfView() = runDesktopComposeUiTest(1280, 720) {
        Strings.current = Strings.forLanguage("fr")
        mainClock.autoAdvance = false
        val engine = FakePlayerEngine()
        val base = DemoGraph()
        val resolver = object : TrailerStreamResolver {
            override suspend fun resolve(youtubeKey: String, lowEnd: Boolean) =
                TrailerStream("https://cdn.example/hero-$youtubeKey.mp4", "https://cdn.example/hero.m4a")
        }
        val graph = object : AppGraph by base { override val trailers: TrailerStreamResolver = resolver }
        var heroInView by mutableStateOf(true)
        var muted by mutableStateOf(true)
        var active by mutableStateOf(false)

        setContent {
            LsTheme(LsDevice.Desktop) {
                CompositionLocalProvider(
                    LocalAppGraph provides graph,
                    LocalPlayerEngineFactory provides { engine },
                    LocalLsPerf provides LsPerf(lite = false, reducedMotion = false),
                ) {
                    Hero(
                        slide = HeroSlide("movie:42", "Interstellar", description = "Dans l'espace."),
                        quiet = active,
                        backgroundOverlay = {
                            HeroBackgroundVideo(
                                trailerKey = "heroKey1",
                                enabled = true,
                                heroInView = heroInView,
                                overlayOpen = false,
                                muted = muted,
                                onActiveChange = { active = it },
                                idleDelayMs = 50L,
                            )
                        },
                        soundControl = if (active) ({ HeroSoundButton(muted = muted, onToggle = { muted = !muted }) }) else null,
                    ) {
                        HeroButtons(onPlay = {}, onInfo = {})
                    }
                }
            }
        }
        settle(300)
        assertTrue(engine.loads.isNotEmpty())
        assertEquals("https://cdn.example/hero-heroKey1.mp4", engine.loads.first().first)
        assertTrue(engine.state.value.muted)

        // Simule démarrage de lecture -> bouton son affiché, bascule muet/son.
        engine.mutableState.value = engine.mutableState.value.copy(started = true)
        settle(200)
        assertTrue(active)
        onAllNodesWithContentDescription("Activer le son").onFirst().performClick()
        settle(150)
        assertFalse(muted)
        assertFalse(engine.state.value.muted)

        // Quitter le Hero -> pause automatique.
        heroInView = false
        settle(150)
        assertTrue(engine.state.value.paused)

        // Erreur flux -> désactive proprement.
        engine.mutableEvents.tryEmit(PlayerEvent.Error("decode"))
        settle(150)
        assertFalse(active)
    }

    @Test
    fun bannersAndOfflineViewRenderAndTriggerCallbacks() = runDesktopComposeUiTest(1280, 800) {
        Strings.current = Strings.forLanguage("fr")
        mainClock.autoAdvance = false
        var dismissedId: String? = null
        var snoozedVersion: String? = null
        var openedUri: String? = null
        var playedReq: PlayRequest? = null
        var retried = false
        var settingsOpened = false
        val uriHandler = object : UriHandler {
            override fun openUri(uri: String) { openedUri = uri }
        }
        val entries = listOf(OfflineTitleEntry("movie:42", sampleMovie))

        setContent {
            LsTheme(LsDevice.Desktop) {
                CompositionLocalProvider(LocalUriHandler provides uriHandler) {
                    Box(Modifier.fillMaxSize()) {
                        androidx.compose.foundation.layout.Column {
                            HomeBannersSlot(
                                announcement = HomeAnnouncement("ann-1", "Info système", "Nouvelle version prête", AnnouncementLevel.Warning),
                                updateNotice = AppUpdateNotice("2.4.0", notes = "Perf", sizeLabel = "40 Mo", downloadUrl = "https://laststream.app/update"),
                                onDismissAnnouncement = { dismissedId = it },
                                onSnoozeUpdate = { snoozedVersion = it },
                            )
                            OfflineHomeView(
                                entries = entries,
                                retryFocus = remember { FocusRequester() },
                                memory = rememberFocusMemory(),
                                actions = OfflineHomeActions(
                                    onPlay = { playedReq = it },
                                    onRetry = { retried = true },
                                    onOpenSettings = { settingsOpened = true },
                                    onOpenDownloads = {},
                                ),
                                noNetwork = true,
                            )
                        }
                    }
                }
            }
        }
        settle(300)
        assertTrue(hasText("Info système"))
        assertTrue(hasText("Mise à jour disponible (v2.4.0)"))
        assertTrue(hasText("Pas de connexion internet"))
        assertTrue(hasText("Téléchargés"))

        onAllNodesWithContentDescription("Fermer l’annonce").onFirst().performClick()
        assertEquals("ann-1", dismissedId)

        onAllNodesWithText("Mettre à jour").onFirst().performClick()
        assertEquals("https://laststream.app/update", openedUri)

        onAllNodesWithText("Plus tard").onFirst().performClick()
        assertEquals("2.4.0", snoozedVersion)

        onAllNodesWithText("Interstellar").onFirst().performClick()
        assertEquals("42", playedReq?.title?.id)

        onAllNodesWithText("Réessayer").onFirst().performClick()
        assertTrue(retried)
        onAllNodesWithText("Réglages").onFirst().performClick()
        assertTrue(settingsOpened)
    }

    @Test
    fun homeScreenSwitchesToOfflineViewWhenCatalogFails() = runDesktopComposeUiTest(1280, 720) {
        Strings.current = Strings.forLanguage("fr")
        mainClock.autoAdvance = false
        val base = DemoGraph()
        val failingCatalog = object : CatalogRepository by base.catalog {
            override suspend fun home(): List<app.laststream.core.model.HomeRow> = error("offline")
        }
        val dlFlow = MutableStateFlow(listOf(DownloadItem("movie:42", sampleMovie, state = DownloadState.Done)))
        val dlRepo = object : DownloadsRepository by base.downloads {
            override val items = dlFlow
        }
        val graph = object : AppGraph by base {
            override val catalog = failingCatalog
            override val downloads = dlRepo
        }
        val nav = FakeNavigator()

        setContent {
            LsTheme(LsDevice.Desktop) {
                CompositionLocalProvider(
                    LocalAppGraph provides graph,
                    LocalNavigator provides nav,
                    LocalCatalogCache provides CatalogCache(),
                ) {
                    HomeScreen()
                }
            }
        }
        settle(600)
        assertTrue(hasText("Le catalogue ne répond pas"))
        assertTrue(hasText("Interstellar"))
        onAllNodesWithText("Interstellar").onFirst().performClick()
        settle(200)
        assertTrue(nav.history.any { it is Route.Player })
    }

    @Test
    fun homeScreenRendersHeroBannersQuickFiltersAndCustomizeSheet() = runDesktopComposeUiTest(1440, 900) {
        Strings.current = Strings.forLanguage("fr")
        mainClock.autoAdvance = false
        val base = DemoGraph()
        val settings = InMemorySettings().apply {
            set(
                HomeBannerStore.ANNOUNCEMENTS_KEY,
                HomeBannerStore.encodeAnnouncements(listOf(HomeAnnouncement("h1", "Annonce accueil", "Bienvenue", AnnouncementLevel.Info))),
            )
            set(
                HomeBannerStore.UPDATE_NOTICE_KEY,
                HomeBannerStore.encodeUpdate(AppUpdateNotice("3.0.0", notes = "Nouvelle UI", sizeLabel = "35 Mo")),
            )
        }
        val trailers = listOf(
            app.laststream.core.model.TrailerVideo(key = "heroAuto01", name = "Bande-annonce VF", type = "Trailer", lang = "fr", official = true),
        )
        val catalogWithTrailers = object : CatalogRepository by base.catalog {
            override suspend fun detail(type: MediaType, id: String) =
                base.catalog.detail(type, id).copy(trailerYoutubeKey = "heroAuto01", trailers = trailers)
        }
        val resolver = object : TrailerStreamResolver {
            override suspend fun resolve(youtubeKey: String, lowEnd: Boolean) =
                TrailerStream("https://cdn.example/$youtubeKey.mp4", "https://cdn.example/$youtubeKey.m4a")
        }
        val graph = object : AppGraph by base {
            override val settings: Settings = settings
            override val catalog: CatalogRepository = catalogWithTrailers
            override val trailers: TrailerStreamResolver = resolver
        }
        val nav = FakeNavigator()
        val engine = FakePlayerEngine()

        setContent {
            LsTheme(LsDevice.Desktop) {
                CompositionLocalProvider(
                    LocalAppGraph provides graph,
                    LocalNavigator provides nav,
                    LocalCatalogCache provides CatalogCache(),
                    LocalPlayerEngineFactory provides { engine },
                    LocalLsPerf provides LsPerf(lite = false, reducedMotion = false),
                ) {
                    HomeScreen()
                }
            }
        }
        settle(800)
        assertTrue(hasText("Annonce accueil"))
        assertTrue(hasText("Mise à jour disponible (v3.0.0)"))
        assertTrue(hasText("Lecture"))

        // Fermer les bandeaux pour révéler la barre de filtres sous le Hero
        onAllNodesWithContentDescription("Fermer l’annonce").onFirst().performClick()
        settle(200)
        onAllNodesWithText("Plus tard").onFirst().performClick()
        settle(200)

        // Lancer la bande-annonce depuis le Hero puis fermer
        onAllNodesWithText("Bande-annonce").onFirst().performClick()
        settle(400)
        onAllNodesWithContentDescription("Fermer").onFirst().performClick()
        settle(300)

        // Filtrer Hors-ligne puis Films puis Tout
        assertTrue(hasText("Tout"))
        onAllNodesWithText("Dispo hors-ligne").onFirst().performClick()
        settle(300)
        onAllNodesWithText("Films").onFirst().performClick()
        settle(200)
        onAllNodesWithText("Tout").onFirst().performClick()
        settle(200)

        // Ouvrir puis fermer Personnaliser
        onAllNodesWithText("Personnaliser").onFirst().performClick()
        settle(400)
        assertTrue(hasText("Personnaliser l’accueil"))
        onAllNodesWithText("Terminé").onFirst().performClick()
        settle(300)
    }
}
