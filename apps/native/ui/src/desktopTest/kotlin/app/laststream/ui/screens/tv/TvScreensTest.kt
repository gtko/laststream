package app.laststream.ui.screens.tv

import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.test.ComposeUiTest
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.SemanticsNodeInteractionCollection
import androidx.compose.ui.test.onAllNodesWithContentDescription
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onFirst
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performKeyInput
import androidx.compose.ui.test.pressKey
import androidx.compose.ui.test.runDesktopComposeUiTest
import app.laststream.core.demo.DemoGraph
import app.laststream.core.i18n.Strings
import app.laststream.core.i18n.TvStrings
import app.laststream.core.model.TvChannel
import app.laststream.core.model.TvFavorites
import app.laststream.core.model.TvStream
import app.laststream.player.PlayerEvent
import app.laststream.ui.design.InputMode
import app.laststream.ui.design.InputModeState
import app.laststream.ui.design.LsDevice
import app.laststream.ui.design.LsTheme
import app.laststream.ui.design.LsTvWidth
import app.laststream.ui.nav.LocalAppGraph
import app.laststream.ui.nav.LocalNavigator
import app.laststream.ui.nav.Route
import app.laststream.ui.screens.FakeNavigator
import app.laststream.ui.screens.FakePlayerEngine
import app.laststream.ui.screens.player.LocalPlayerEngineFactory
import app.laststream.ui.screens.streaming.StreamingScreen
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

/** Écrans TV et Streaming rendus sur les données de démonstration (DemoGraph), faux moteur de lecture. */
@OptIn(ExperimentalTestApi::class)
class TvScreensTest {
    private val t = TvStrings.fr

    private class Env(val graph: DemoGraph = DemoGraph(), val nav: FakeNavigator = FakeNavigator(), val engine: FakePlayerEngine = FakePlayerEngine())

    private fun show(device: LsDevice = LsDevice.Desktop, env: Env = Env(), w: Int = 1440, h: Int = 900, content: @Composable () -> Unit, check: ComposeUiTest.(Env) -> Unit) {
        Strings.current = Strings.forLanguage("fr")
        runDesktopComposeUiTest(w, h) {
            mainClock.autoAdvance = false
            setContent {
                val input = if (device == LsDevice.Tv) InputModeState(InputMode.Remote) else null
                LsTheme(device, tvWidth = LsTvWidth.SMALL, inputMode = input) {
                    CompositionLocalProvider(
                        LocalAppGraph provides env.graph,
                        LocalNavigator provides env.nav,
                        LocalPlayerEngineFactory provides { env.engine },
                    ) { content() }
                }
            }
            settle()
            check(env)
        }
    }

    private fun ComposeUiTest.settle(ms: Long = 1500) = repeat((ms / 100).toInt()) {
        mainClock.advanceTimeBy(100)
        Thread.sleep(10)
    }

    private fun ComposeUiTest.texts(s: String, sub: Boolean = false): SemanticsNodeInteractionCollection =
        onAllNodesWithText(s, substring = sub, useUnmergedTree = true)

    private fun ComposeUiTest.has(s: String, sub: Boolean = false) = texts(s, sub).fetchSemanticsNodes().isNotEmpty()

    private fun ComposeUiTest.tap(s: String) {
        texts(s).onFirst().performClick()
        settle()
    }

    /** Le bouton le plus à gauche (première carte de la rangée) parmi ceux qui portent [label]. */
    private fun ComposeUiTest.leftmost(label: String): androidx.compose.ui.test.SemanticsNodeInteraction {
        val all = onAllNodesWithContentDescription(label, useUnmergedTree = true)
        val i = all.fetchSemanticsNodes().withIndex().minBy { it.value.boundsInRoot.left }.index
        return all[i]
    }

    @Test
    fun accueilTvPuisChaqueOnglet() = show(content = { TvScreen() }) {
        assertTrue(has(t.liveNow), "pas de « En direct maintenant »")
        assertTrue(has(t.zap))
        tap(t.guide)
        assertTrue(has(t.tvLiveTitle) && has(t.myPlaylist), "en-tête du guide absent")
        assertTrue(has(t.allChannels) && has(t.freeChannels), "filtres du guide absents")
        tap("Pluto TV")
        tap(t.tonight)
        assertTrue(has(t.primeTime) || has(t.noEvening))
        tap(t.replay)
        assertTrue(has(t.seeDetails) && has(t.tabReality) && has(t.weekPicks), "replay Tauri absent")
    }

    @Test
    fun regarderEnDirectOuvreLeDirect() = show(content = { TvScreen() }) { env ->
        tap(t.watchLive)
        assertTrue(env.nav.history.any { it is Route.LiveTv }, "historique : ${env.nav.history}")
    }

    @Test
    fun accueilTvSurTelephoneEtTele() {
        show(LsDevice.Phone, w = 390, h = 844, content = { TvScreen() }) { assertTrue(has(t.liveNow)) }
        show(LsDevice.Tv, w = 1280, h = 720, content = { TvScreen(initialTab = TvTab.Tonight.ordinal) }) { assertTrue(has(t.primeTime) || has(t.noEvening)) }
    }

    @Test
    fun favorisDuGuideEtRangeeDAccueil() = show(h = 2400, content = { TvScreen() }) { env ->
        assertFalse(has(t.yourFavorites))
        tap(t.guide)
        tap(t.favorites)
        assertTrue(has(t.noFavorites), "message des favoris vides absent")
        tap(t.allChannels)
        onAllNodesWithContentDescription(fill(t.addFav, "name" to "Docs Démo"), useUnmergedTree = true).onFirst().performClick()
        settle()
        assertTrue(onAllNodesWithContentDescription(fill(t.removeFav, "name" to "Docs Démo"), useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty())
        assertTrue(listOf(null, "p1").any { env.graph.settings.get(TvFavorites.storageKey(it)) != null }, "favoris non gardés")
        tap(t.live)
        assertTrue(has(t.yourFavorites), "rangée des favoris absente")
        tap(t.manage)
        assertTrue(onAllNodesWithContentDescription(fill(t.removeFav, "name" to "Docs Démo"), useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty())
        assertFalse(onAllNodesWithContentDescription(fill(t.addFav, "name" to "Démo Un"), useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty())
    }

    private val a = TvChannel("a", "Alpha", num = 1, streams = listOf(TvStream("https://a/1.m3u8"), TvStream("https://a/2.m3u8")))
    private val b = TvChannel("b", "Bravo", num = 2, streams = listOf(TvStream("https://b/1.m3u8")))

    @Test
    fun leDirectBasculeSurLeFluxSuivantPuisZappe() = show(content = { LivePlayerScreen(a, listOf(a, b)) }) { env ->
        assertEquals("https://a/1.m3u8", env.engine.loads.last().first)
        env.engine.mutableEvents.tryEmit(PlayerEvent.Error("panne"))
        settle()
        assertEquals("https://a/2.m3u8", env.engine.loads.last().first)
        onRoot().performKeyInput { pressKey(Key.DirectionDown) }
        settle()
        assertEquals("https://b/1.m3u8", env.engine.loads.last().first)
        onRoot().performKeyInput { pressKey(Key.Enter) }
        onRoot().performKeyInput { pressKey(Key.Spacebar) }
        settle()
        assertTrue(env.engine.state.value.paused)
        onRoot().performKeyInput { pressKey(Key.Escape) }
        assertTrue(env.nav.history.isNotEmpty())
    }

    @Test
    fun uneChaineSansFluxEstIndisponible() {
        val dead = TvChannel("d", "Delta")
        val env = Env(engine = FakePlayerEngine().apply { onLoad = { it } })
        show(env = env, content = { LivePlayerScreen(dead, emptyList()) }) {
            assertTrue(has(t.channelUnavailable), "pas d'erreur affichée")
            tap(Strings.current.retry)
            assertTrue(has(t.channelUnavailable))
        }
    }

    @Test
    fun leDirectBloqueSansImageFinitIndisponible() {
        val env = Env(engine = FakePlayerEngine().apply { onLoad = { it } })
        show(env = env, content = { LivePlayerScreen(b, listOf(b)) }) {
            settle(21_000)
            assertTrue(has(t.channelUnavailable))
        }
    }

    @Test
    fun streamingPourToiEtCoches() = show(h = 2600, content = { StreamingScreen() }) { env ->
        assertTrue(has("Big Buck Bunny"), "nouveautés absentes")
        assertTrue(has(t.yourChannels) && has(t.upcoming))
        leftmost(t.markSeen).performClick()
        settle()
        assertTrue("aqz-KE-bpKQ" in env.graph.streaming.seen.value)
        leftmost(t.watchLater).performClick()
        settle()
        assertTrue(env.graph.streaming.later.value.any { it.id == "aqz-KE-bpKQ" }, env.graph.streaming.later.value.toString())
        tap("Blender")
        assertTrue(has(t.newVideosOf.replace("{name}", "Blender")))
        tap("Big Buck Bunny")
    }

    @Test
    fun streamingAutresOnglets() = show(content = { StreamingScreen() }) { env ->
        tap(t.live)
        assertTrue(has("Atelier Blender en direct"))
        tap(t.videos)
        assertTrue(has("Big Buck Bunny"))
        tap(t.watchLater)
        assertTrue(has("Sintel"))
        tap(t.myChannels)
        assertTrue(has(t.followedChannels, sub = true))
        tap("Twitch")
        texts(t.unfollow).onFirst().performClick()
        settle()
        assertEquals(1, env.graph.streaming.channels.value.size)
    }

    @Test
    fun streamingSansChaine() {
        val env = Env()
        kotlinx.coroutines.runBlocking {
            env.graph.streaming.channels.value.toList().forEach { env.graph.streaming.unfollow(it.p, it.id) }
        }
        show(env = env, content = { StreamingScreen() }) {
            assertTrue(has(t.followCreators))
            tap(t.live)
            assertTrue(has(t.followTwitch))
            assertTrue(has(t.liveInFrench))
            texts(t.follow).onFirst().performClick()
            settle()
            assertFalse(env.graph.streaming.channels.value.isEmpty())
        }
    }

    @Test
    fun mesChainesSurTele() = show(LsDevice.Tv, w = 1280, h = 720, content = { StreamingScreen(initialTab = 3) }) {
        assertTrue(has(t.followedChannels, sub = true))
        assertTrue(has("YouTube"))
    }
}
