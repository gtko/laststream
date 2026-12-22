package app.laststream.ui.screens.player

import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.ComposeUiTest
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onFirst
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performSemanticsAction
import androidx.compose.ui.test.runDesktopComposeUiTest
import androidx.compose.ui.graphics.toAwtImage
import app.laststream.core.i18n.Strings
import app.laststream.core.model.PlayRequest
import app.laststream.core.model.TvChannel
import app.laststream.core.model.TvStream
import app.laststream.core.repo.AppGraph
import app.laststream.core.repo.SensitiveScenes
import app.laststream.player.PlayerState
import app.laststream.ui.design.LsDevice
import app.laststream.ui.design.LsTheme
import app.laststream.ui.nav.LocalAppGraph
import app.laststream.ui.nav.LocalNavigator
import app.laststream.ui.screens.FakeNavigator
import app.laststream.ui.screens.FakePlayerEngine
import app.laststream.ui.screens.ScreenGraph
import app.laststream.ui.screens.settings.AppPreferences
import app.laststream.ui.screens.settings.PrefsMapping
import app.laststream.ui.screens.settings.SettingsScreen
import app.laststream.ui.screens.settings.SettingsSection
import app.laststream.ui.screens.tv.LivePlayerScreen
import kotlinx.coroutines.runBlocking
import java.io.File
import javax.imageio.ImageIO
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

/** Scènes sensibles à l'écran : masque et étiquette du lecteur, profil enfant, direct, et réglage du profil. */
@OptIn(ExperimentalTestApi::class)
class SensitiveLayersTest {
    private class SensitiveGraph(override val sensitive: SensitiveScenes, val base: PlayerGraph = PlayerGraph(ScreenGraph(null))) : AppGraph by base

    private val engine = FakePlayerEngine(PlayerState(positionSec = 100.0, durationSec = 7200.0, started = true, paused = false)).apply {
        sample = IntArray(224 * 224) { if (it % 224 < 112) 0xFFFF0000.toInt() else 0xFF205080.toInt() }
    }

    private fun graph(scenes: SensitiveScenes = FakeSensitiveScenes(), categories: Set<String> = setOf("blood"), mode: String = "blur") =
        SensitiveGraph(scenes).also { AppPreferences.of(it.settings).options.sensitive.set(PrefsMapping.sensitiveJson(categories, mode)) }

    private fun screen(g: AppGraph, device: LsDevice = LsDevice.Desktop, content: @Composable () -> Unit, test: ComposeUiTest.() -> Unit) {
        Strings.current = Strings.forLanguage("fr")
        runDesktopComposeUiTest(1280, 720) {
            mainClock.autoAdvance = false
            setContent {
                LsTheme(device) {
                    CompositionLocalProvider(LocalAppGraph provides g, LocalNavigator provides FakeNavigator(), LocalPlayerEngineFactory provides { engine }) { content() }
                }
            }
            settle()
            test()
        }
    }

    private fun player(g: SensitiveGraph, device: LsDevice = LsDevice.Desktop, test: ComposeUiTest.() -> Unit) =
        screen(g, device, { PlayerScreen(PlayRequest(g.base.movie, startSec = 100.0)) }, test)

    private fun ComposeUiTest.settle(ms: Int = 2_000) = repeat(ms / 100) { mainClock.advanceTimeBy(100); Thread.sleep(3) }
    private fun ComposeUiTest.masked() = onAllNodesWithTag("sensitive-mask").fetchSemanticsNodes().isNotEmpty()
    private fun ComposeUiTest.has(text: String) = onAllNodesWithText(text, substring = true).fetchSemanticsNodes().isNotEmpty()
    private fun ComposeUiTest.pixel(x: Int, y: Int) = onRoot().captureToImage().toAwtImage().also { img ->
        System.getenv("LS_CAPTURE")?.let { ImageIO.write(img, "png", File(it)) }
    }.getRGB(x, y) and 0xFFFFFF

    @Test
    fun laSceneEstFlouteeEtAfficheeSurDemande() = player(graph()) {
        assertTrue(masked() && has("Scène masquée : sang"))
        val left = pixel(200, 400)
        assertTrue(left shr 16 > 150 && left and 0xFF < 100, "le masque garde les couleurs : ${left.toString(16)}")
        onAllNodesWithText("Afficher").onFirst().performSemanticsAction(SemanticsActions.OnClick)
        settle()
        assertFalse(masked() || has("Scène masquée"))
    }

    @Test
    fun lEcranNoirNeMontreRien() = player(graph(mode = "hide")) {
        assertTrue(masked())
        assertEquals(0, pixel(200, 400))
    }

    @Test
    fun unProfilEnfantNePeutPasAfficher() {
        val g = graph()
        runBlocking { g.auth.signIn("", ""); g.auth.openProfile("p2") }
        AppPreferences.of(g.settings).options.sensitive.set(PrefsMapping.sensitiveJson(setOf("blood"), "blur"))
        player(g) {
            assertTrue(masked() && has("Scène masquée"))
            assertFalse(has("Afficher"))
        }
    }

    @Test
    fun rienNEstMasqueSansChoixDuProfil() = player(graph(categories = emptySet()), LsDevice.Tv) { assertFalse(masked()) }

    @Test
    fun leDirectEstMasqueAussi() {
        val ch = TvChannel("a", "Alpha", num = 1, streams = listOf(TvStream("https://a/1.m3u8")))
        screen(graph(), LsDevice.Tv, { LivePlayerScreen(ch, listOf(ch)) }) { assertTrue(masked() && has("Scène masquée")) }
        screen(graph(FakeSensitiveScenes(broken = true)), LsDevice.Tv, { LivePlayerScreen(ch, listOf(ch)) }) {
            assertFalse(masked())
            assertTrue(has("n’a pas pu démarrer"), "l'échec est annoncé")
        }
    }

    @Test
    fun leReglageDitCeQuIlFaitVraiment() {
        screen(graph(), content = { SettingsScreen(SettingsSection.Family) }) {
            assertTrue(has("télécharge environ 44 Mo") && has("Prêt : les scènes choisies seront masquées"))
        }
        screen(graph(FakeSensitiveScenes(supported = false)), content = { SettingsScreen(SettingsSection.Family) }) {
            assertTrue(has("aucune scène n’y sera masquée"))
            assertFalse(has("Prêt :"))
        }
        screen(graph(FakeSensitiveScenes(broken = true)), content = { SettingsScreen(SettingsSection.Family) }) {
            assertTrue(has("n’a pas pu être préparée"))
        }
    }
}
