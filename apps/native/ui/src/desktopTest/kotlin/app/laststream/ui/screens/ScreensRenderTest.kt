package app.laststream.ui.screens

import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.toAwtImage
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.runDesktopComposeUiTest
import app.laststream.core.i18n.Strings
import app.laststream.core.model.MediaType
import app.laststream.core.model.PlayRequest
import app.laststream.player.PlayerState
import app.laststream.ui.design.InputMode
import app.laststream.ui.design.InputModeState
import app.laststream.ui.design.LsDevice
import app.laststream.ui.design.LsTheme
import app.laststream.ui.design.LsTvWidth
import app.laststream.ui.design.Rail
import app.laststream.ui.design.RailEntries
import app.laststream.ui.design.RailScaffold
import app.laststream.ui.nav.LocalAppGraph
import app.laststream.ui.nav.LocalNavigator
import app.laststream.ui.screens.detail.DetailScreen
import app.laststream.ui.screens.player.LocalPlayerEngineFactory
import app.laststream.ui.screens.player.LocalPlayerPreview
import app.laststream.ui.screens.player.LocalWindowControls
import app.laststream.ui.screens.player.PlayerPanel
import app.laststream.ui.screens.player.PlayerScreen
import app.laststream.ui.screens.player.WindowControls
import app.laststream.ui.screens.settings.SettingsScreen
import app.laststream.ui.screens.sources.SourcesScreen
import app.laststream.ui.screens.sources.AddonFicheScreen
import app.laststream.ui.screens.downloads.DownloadsScreen
import app.laststream.ui.screens.settings.SettingsSection
import java.io.File
import javax.imageio.ImageIO
import kotlin.test.Test
import kotlin.test.assertTrue

/**
 * Captures des écrans fiche, lecteur et réglages (apps/native/ui/build/screens/) en TV 1280×720, bureau 1440×900 et
 * téléphone 390×844, à comparer aux références web (apps/web/tests/visual/{tv,desktop,mobile}). Catalogue factice du
 * site, faux moteur de lecture.
 */
@OptIn(ExperimentalTestApi::class)
class ScreensRenderTest {
    private val out = File(System.getProperty("gallery.out") ?: "build/gallery").resolveSibling("screens").apply { mkdirs() }
    private val art = System.getProperty("gallery.art")?.let(::File)

    private enum class Dev(val w: Int, val h: Int, val device: LsDevice, val tag: String) {
        Tv(1280, 720, LsDevice.Tv, "tv-1280x720"),
        Desktop(1440, 900, LsDevice.Desktop, "bureau-1440x900"),
        Mobile(390, 844, LsDevice.Phone, "mobile-390x844"),
    }

    private fun render(name: String, dev: Dev, settleMs: Long = 2600, withRail: Boolean = false, graph: ScreenGraph = ScreenGraph(art), engine: FakePlayerEngine? = null, panel: PlayerPanel? = null, content: @Composable () -> Unit) {
        // Captures en français, comme les références web.
        Strings.current = Strings.forLanguage("fr")
        runDesktopComposeUiTest(dev.w, dev.h) {
            mainClock.autoAdvance = false
            setContent {
                val input = if (dev == Dev.Tv) InputModeState(InputMode.Remote) else null
                LsTheme(dev.device, tvWidth = LsTvWidth.SMALL, inputMode = input) {
                    CompositionLocalProvider(
                        LocalAppGraph provides graph,
                        LocalNavigator provides FakeNavigator(),
                        LocalPlayerEngineFactory provides { engine ?: FakePlayerEngine() },
                        LocalPlayerPreview provides panel,
                        LocalWindowControls provides object : WindowControls {
                            override val isFullscreen = false
                            override fun toggleFullscreen() {}
                        },
                    ) {
                        if (withRail) {
                            RailScaffold(rail = { Rail(RailEntries.main(), "home", {}, "Alex", Color(0xFFFF5A36), {}) }) { content() }
                        } else content()
                    }
                }
            }
            // Les images locales se chargent sur d'autres fils : on laisse passer du temps réel entre les images.
            repeat((settleMs / 100).toInt()) {
                mainClock.advanceTimeBy(100)
                Thread.sleep(25)
            }
            val image = onRoot().captureToImage().toAwtImage()
            val file = File(out, "$name-${dev.tag}.png")
            ImageIO.write(image, "png", file)
            assertTrue(file.length() > 0, "capture vide : $file")
        }
    }

    private fun playing() = FakePlayerEngine(PlayerState(tracks = FakePlayerEngine.TRACKS, bufferedAheadSec = 240.0)).apply {
        onLoad = { it.copy(started = true, paused = false, durationSec = 7080.0, bufferedAheadSec = 240.0) }
    }

    private val addonRef = app.laststream.core.model.AddonRef("https://addon.demo", "series", "libres:courts")
    private fun movieRequest(g: ScreenGraph) = PlayRequest(g.movie, startSec = 1925.0)
    private fun episodeRequest(g: ScreenGraph) = PlayRequest(g.series, 1, 3, startSec = 1010.0)

    // ---------- Fiche ----------
    @Test fun ficheFilmTv() = render("fiche-film", Dev.Tv, withRail = true) { DetailScreen(MediaType.Movie, "1001") }
    @Test fun ficheFilmBureau() = render("fiche-film", Dev.Desktop, withRail = true) { DetailScreen(MediaType.Movie, "1001") }
    @Test fun ficheFilmMobile() = render("fiche-film", Dev.Mobile) { DetailScreen(MediaType.Movie, "1001") }
    @Test fun ficheSerieTv() = render("fiche-serie", Dev.Tv, withRail = true) { DetailScreen(MediaType.Series, "2001") }
    @Test fun ficheSerieBureau() = render("fiche-serie", Dev.Desktop, withRail = true) { DetailScreen(MediaType.Series, "2001") }
    @Test fun ficheSerieMobile() = render("fiche-serie", Dev.Mobile) { DetailScreen(MediaType.Series, "2001") }

    // ---------- Lecteur ----------
    @Test fun lecteurTv() = ScreenGraph(art).let { g -> render("lecteur", Dev.Tv, graph = g, engine = playing()) { PlayerScreen(episodeRequest(g)) } }
    @Test fun lecteurBureau() = ScreenGraph(art).let { g -> render("lecteur", Dev.Desktop, graph = g, engine = playing()) { PlayerScreen(movieRequest(g)) } }
    @Test fun lecteurMobile() = ScreenGraph(art).let { g -> render("lecteur", Dev.Mobile, graph = g, engine = playing()) { PlayerScreen(movieRequest(g)) } }
    @Test fun lecteurPistesBureau() = ScreenGraph(art).let { g -> render("lecteur-pistes", Dev.Desktop, graph = g, engine = playing(), panel = PlayerPanel.Tracks) { PlayerScreen(episodeRequest(g)) } }
    @Test fun lecteurChargementTv() = ScreenGraph(art).let { g ->
        val e = FakePlayerEngine().apply { onLoad = { it } }
        render("lecteur-chargement", Dev.Tv, graph = g, engine = e) { PlayerScreen(movieRequest(g)) }
    }
    @Test fun lecteurErreurBureau() = ScreenGraph(art).let { g ->
        g.streams = emptyList()
        render("lecteur-erreur", Dev.Desktop, graph = g, engine = playing()) { PlayerScreen(movieRequest(g)) }
    }

    // ---------- Réglages ----------
    @Test fun reglagesTv() = render("reglages", Dev.Tv, withRail = true) { SettingsScreen() }
    @Test fun reglagesBureau() = render("reglages", Dev.Desktop, withRail = true) { SettingsScreen() }
    @Test fun reglagesMobile() = render("reglages", Dev.Mobile) { SettingsScreen() }
    @Test fun reglagesLanguesBureau() = render("reglages-langues", Dev.Desktop, withRail = true) { SettingsScreen(SettingsSection.Languages) }
    @Test fun reglagesApparenceBureau() = render("reglages-apparence", Dev.Desktop, withRail = true) { SettingsScreen(SettingsSection.Appearance) }
    @Test fun reglagesCompteMobile() = render("reglages-compte", Dev.Mobile) { SettingsScreen(SettingsSection.Account) }

    // ---------- Sources et téléchargements ----------
    @Test fun sourcesTv() = render("sources", Dev.Tv, withRail = true) { SourcesScreen() }
    @Test fun sourcesBureau() = render("sources", Dev.Desktop, withRail = true) { SourcesScreen() }
    @Test fun sourcesMobile() = render("sources", Dev.Mobile) { SourcesScreen() }
    @Test fun ficheAddonTv() = render("fiche-addon", Dev.Tv, withRail = true) { AddonFicheScreen(addonRef) }
    @Test fun ficheAddonBureau() = render("fiche-addon", Dev.Desktop, withRail = true) { AddonFicheScreen(addonRef) }
    @Test fun ficheAddonMobile() = render("fiche-addon", Dev.Mobile) { AddonFicheScreen(addonRef) }
    @Test fun ficheAddonAbsenteBureau() = render("fiche-addon-absente", Dev.Desktop, withRail = true) { AddonFicheScreen(app.laststream.core.model.AddonRef("https://inconnue.test", "movie", "x")) }
    @Test fun telechargementsTv() = render("telechargements", Dev.Tv, withRail = true) { DownloadsScreen() }
    @Test fun telechargementsBureau() = render("telechargements", Dev.Desktop, withRail = true) { DownloadsScreen() }
    @Test fun telechargementsMobile() = render("telechargements", Dev.Mobile) { DownloadsScreen() }
}
