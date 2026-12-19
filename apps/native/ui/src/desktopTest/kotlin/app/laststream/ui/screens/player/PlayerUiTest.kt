package app.laststream.ui.screens.player

import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.ComposeUiTest
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.SemanticsNodeInteractionCollection
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.onAllNodesWithContentDescription
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onFirst
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.printToString
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.runDesktopComposeUiTest
import app.laststream.core.i18n.Strings
import app.laststream.core.model.PlayRequest
import app.laststream.core.model.StreamSource
import app.laststream.player.PlayerState
import app.laststream.ui.design.InputMode
import app.laststream.ui.design.InputModeState
import app.laststream.ui.design.LsDevice
import app.laststream.ui.design.LsTheme
import app.laststream.ui.design.LsTvWidth
import app.laststream.ui.nav.LocalAppGraph
import app.laststream.ui.nav.LocalNavigator
import app.laststream.ui.screens.FakeNavigator
import app.laststream.ui.screens.FakePlayerEngine
import app.laststream.ui.screens.ScreenGraph
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue

/** Lecteur rendu avec ses barres, sa barre de position et ses panneaux (Sources, Infos, Partager, Réagir ici). */
@OptIn(ExperimentalTestApi::class)
class PlayerUiTest {
    private class Env(val graph: ScreenGraph = ScreenGraph(null), val nav: FakeNavigator = FakeNavigator(), val engine: RecordingEngine = playing())

    private companion object {
        fun playing() = RecordingEngine(FakePlayerEngine(PlayerState(tracks = FakePlayerEngine.TRACKS, bufferedAheadSec = 240.0)).apply {
            onLoad = { it.copy(started = true, paused = false, durationSec = 7080.0, positionSec = 300.0, bufferedAheadSec = 240.0) }
        })
    }

    private fun show(device: LsDevice = LsDevice.Desktop, panel: PlayerPanel? = null, env: Env = Env(), w: Int = 1440, h: Int = 900, content: @Composable (Env) -> Unit = { PlayerScreen(PlayRequest(it.graph.movie, startSec = 300.0)) }, check: ComposeUiTest.(Env) -> Unit) {
        Strings.current = Strings.forLanguage("fr")
        runDesktopComposeUiTest(w, h) {
            mainClock.autoAdvance = false
            setContent {
                val input = when (device) {
                    LsDevice.Tv -> InputModeState(InputMode.Remote)
                    LsDevice.Phone -> InputModeState(InputMode.Touch)
                    else -> null
                }
                LsTheme(device, tvWidth = LsTvWidth.SMALL, inputMode = input) {
                    CompositionLocalProvider(
                        LocalAppGraph provides env.graph,
                        LocalNavigator provides env.nav,
                        LocalPlayerEngineFactory provides { env.engine },
                        LocalPlayerPreview provides panel,
                    ) { content(env) }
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

    private fun clickLabel(s: String, sub: Boolean) = SemanticsMatcher("onClickLabel $s") { n ->
        val l = n.config.getOrNull(SemanticsActions.OnClick)?.label
        l != null && (if (sub) l.contains(s) else l == s)
    }

    /** Libellé tel quel, sinon en capitales (titres de section `uppercase` de LsText). */
    private fun ComposeUiTest.nodes(s: String, sub: Boolean): SemanticsNodeInteractionCollection =
        rawNodes(s, sub).takeIf { it.fetchSemanticsNodes().isNotEmpty() } ?: rawNodes(s.uppercase(), sub)

    private fun ComposeUiTest.rawNodes(s: String, sub: Boolean): SemanticsNodeInteractionCollection = listOf(
        onAllNodes(clickLabel(s, sub), useUnmergedTree = true),
        onAllNodesWithContentDescription(s, substring = sub, useUnmergedTree = true),
        onAllNodesWithText(s, substring = sub, useUnmergedTree = true),
    ).firstOrNull { it.fetchSemanticsNodes().isNotEmpty() } ?: onAllNodesWithText(s, substring = sub, useUnmergedTree = true)

    private fun ComposeUiTest.has(s: String, sub: Boolean = false) = nodes(s, sub).fetchSemanticsNodes().isNotEmpty()

    private fun ComposeUiTest.tap(s: String, sub: Boolean = false) {
        nodes(s, sub).onFirst().performClick()
        settle(600)
    }

    @Test
    fun boutonsDansLOrdreDuWeb() = show { _ ->
        println(onRoot(useUnmergedTree = true).printToString(Int.MAX_VALUE))
        listOf("Watch party", "Qui est à l’écran ?", "Chercher une réplique (D)", "Infos", "Réglages (vitesse, options)", "Réagir ici", "Partager", "Audio et sous-titres", "Sources")
            .forEach { assertTrue(has(it), "bouton $it") }
        tap("Infos")
        assertTrue(has("Lecture"))
        assertTrue(has("mpv"))
    }

    @Test
    fun tvSansPartageNiMarquage() = show(LsDevice.Tv, w = 1280, h = 720) { _ ->
        assertTrue(!has("Partager"))
        assertTrue(!has("Watch party"))
        assertTrue(has("Sources"))
    }

    @Test
    fun panneauSourcesFiltresTriEtChoix() {
        val env = Env()
        env.graph.streams = listOf(
            StreamSource("r", "Gardiens.2025.2160p.REMUX.HDR.TrueHD", "https://example.invalid/r.mkv", "Torrentio", "2160p", 70_000_000_000, "fr", score = 0.99),
            StreamSource("w", "Gardiens.2025.2160p.WEB-DL.HEVC [RD+]", "https://example.invalid/w.mkv", "Real-Debrid", "2160p", 9_000_000_000, "fr", score = 0.9, cached = true),
            StreamSource("h", "Gardiens.2025.1080p.WEB", "https://example.invalid/h.mkv", "Torrentio", "1080p", 2_400_000_000, "en", filename = "Gardiens.2025.1080p.WEB.mkv", score = 0.8),
        )
        show(panel = PlayerPanel.Sources, env = env) { e ->
            assertTrue(has("3 sources", sub = true))
            assertTrue(has("4K · 2160p"))
            assertEquals("https://example.invalid/w.mkv", e.engine.fake.loads.first().first, "la 4K légère, pas le REMUX de 70 Go")
            listOf("HDR", "Cache uniquement ⚡", "Réinitialiser", "VF", "Taille", "Débit", "Qualité", "Recommandé", "Réinitialiser").forEach { tap(it) }
            tap("Gardiens.2025.1080p.WEB", sub = true)
            settle()
            assertTrue(e.engine.fake.loads.any { it.first.endsWith("h.mkv") })
        }
    }

    @Test
    fun panneauPartagerClipAmiEtSalon() = show(panel = PlayerPanel.Share) { e ->
        assertTrue(has("Clip de 15 s"))
        tap("Créer le clip")
        settle()
        assertTrue(has("/clips/", sub = true))
        tap("Copier le chemin")
        tap("Ouvrir le dossier")
        tap("Partager…")
        if (has("Envoyer à un ami")) tap("Camille")
        tap("Regarder ensemble")
        settle()
        assertTrue(e.nav.history.any { it is app.laststream.ui.nav.Route.Party })
    }

    @Test
    fun reagirIciPoseUneReaction() = show(panel = PlayerPanel.React) { e ->
        assertTrue(has("Visible : amis"))
        tap("Plus d’emojis")
        tap("🍿")
        settle()
        val posted = kotlinx.coroutines.runBlocking { e.graph.social.notes.notes(noteTargetOf(PlayRequest(e.graph.movie))!!) }
        assertTrue(posted.any { it.body == "🍿" })
    }

    @Test
    fun infosEtReglages() = show(panel = PlayerPanel.Info) { _ ->
        assertTrue(has("Les Gardiens du phare"))
        assertTrue(has("Distribution") && has("Lecture"))
    }

    @Test
    fun mobileEtSerie() = show(LsDevice.Phone, w = 390, h = 844, content = { PlayerScreen(PlayRequest(it.graph.series, 1, 3, startSec = 100.0)) }) { _ ->
        assertTrue(has("Sources"))
        tap("Réagir ici")
        tap("😂")
        settle()
    }

    @Test
    fun modeCinemaMasqueLeSocial() = show(panel = PlayerPanel.Cinema) { _ ->
        assertTrue(has("Coupe le social, rien n’est perdu"))
        assertTrue(has("Notes et emojis"))
        tap("Pendant 1 heure")
        tap("Jusqu’à la fin de ce film")
        tap("Demandes de watch party")
        tap("Mode cinéma désactivé")
        assertTrue(has("Mode cinéma activé"))
        assertTrue(has("Pour changer la durée", sub = true))
        tap("Mode cinéma activé")
        assertTrue(has("Mode cinéma désactivé"))
    }
}
