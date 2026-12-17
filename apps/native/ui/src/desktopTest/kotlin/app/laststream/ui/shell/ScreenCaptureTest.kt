package app.laststream.ui.shell

import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.graphics.toAwtImage
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.runDesktopComposeUiTest
import app.laststream.core.Platform
import app.laststream.core.i18n.Strings
import app.laststream.ui.App
import app.laststream.ui.design.LsTvWidth
import app.laststream.ui.nav.Route
import app.laststream.ui.screens.FakePlayerEngine
import app.laststream.ui.screens.player.LocalPlayerEngineFactory
import java.io.File
import javax.imageio.ImageIO
import kotlin.test.Test
import kotlin.test.assertTrue

/**
 * Captures PNG des écrans de navigation (apps/native/ui/build/screens/) en TV 1280×720 (largeur logique 1280, comme les
 * références), bureau 1440×900 et téléphone 390×844, avec le catalogue factice des captures du web : à comparer à
 * apps/web/tests/visual/{tv,desktop,mobile}.
 */
@OptIn(ExperimentalTestApi::class)
class ScreenCaptureTest {
    private val out = File(System.getProperty("screens.out") ?: "build/screens").apply { mkdirs() }
    private val art = System.getProperty("gallery.art")?.let(::File)

    private enum class Device(val platform: Platform, val w: Int, val h: Int, val tag: String) {
        Tv(Platform.AndroidTv, 1280, 720, "tv"),
        Desktop(Platform.Desktop, 1440, 900, "bureau"),
        Mobile(Platform.AndroidPhone, 390, 844, "mobile"),
    }

    private fun capture(device: Device, name: String, initial: CaptureGraph.Initial = CaptureGraph.Initial.Profile, route: Route = Route.Home, settleMs: Long = 3000) =
        runDesktopComposeUiTest(device.w, device.h) {
            mainClock.autoAdvance = false
            // Références du web en français.
            Strings.current = Strings.fr
            val graph = CaptureGraph(art, initial)
            setContent {
                CompositionLocalProvider(LocalPlayerEngineFactory provides { FakePlayerEngine() }) {
                    App(device.platform, graph, tvWidth = LsTvWidth.SMALL, initialRoute = route)
                }
            }
            // Les images se décodent hors du fil de l'interface (Coil) : un peu de temps réel entre deux images.
            repeat((settleMs / 100).toInt()) {
                mainClock.advanceTimeBy(100)
                Thread.sleep(25)
            }
            waitForIdle()
            val file = File(out, "${device.tag}-$name-${device.w}x${device.h}.png")
            ImageIO.write(onRoot().captureToImage().toAwtImage(), "png", file)
            assertTrue(file.length() > 0, "capture vide : $file")
        }

    @Test fun tvConnexion() = capture(Device.Tv, "connexion", CaptureGraph.Initial.SignedOut)
    @Test fun tvProfils() = capture(Device.Tv, "profils", CaptureGraph.Initial.Picker)
    @Test fun tvAccueil() = capture(Device.Tv, "accueil")
    @Test fun tvFilms() = capture(Device.Tv, "films", route = Route.Movies)
    @Test fun tvRecherche() = capture(Device.Tv, "recherche", route = Route.Search)
    @Test fun tvMaListe() = capture(Device.Tv, "ma-liste", route = Route.MyList)

    @Test fun bureauConnexion() = capture(Device.Desktop, "connexion", CaptureGraph.Initial.SignedOut)
    @Test fun bureauProfils() = capture(Device.Desktop, "profils", CaptureGraph.Initial.Picker)
    @Test fun bureauAccueil() = capture(Device.Desktop, "accueil")
    @Test fun bureauFilms() = capture(Device.Desktop, "films", route = Route.Movies)
    @Test fun bureauRecherche() = capture(Device.Desktop, "recherche", route = Route.Search)
    @Test fun bureauMaListe() = capture(Device.Desktop, "ma-liste", route = Route.MyList)

    @Test fun mobileConnexion() = capture(Device.Mobile, "connexion", CaptureGraph.Initial.SignedOut)
    @Test fun mobileProfils() = capture(Device.Mobile, "profils", CaptureGraph.Initial.Picker)
    @Test fun mobileAccueil() = capture(Device.Mobile, "accueil")
    @Test fun mobileFilms() = capture(Device.Mobile, "films", route = Route.Movies)
    @Test fun mobileRecherche() = capture(Device.Mobile, "recherche", route = Route.Search)
    @Test fun mobileMaListe() = capture(Device.Mobile, "ma-liste", route = Route.MyList)
}
