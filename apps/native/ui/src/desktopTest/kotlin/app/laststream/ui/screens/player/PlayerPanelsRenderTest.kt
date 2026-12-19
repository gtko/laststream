package app.laststream.ui.screens.player

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.test.ComposeUiTest
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.test.runDesktopComposeUiTest
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.unit.dp
import app.laststream.core.i18n.PlayerTexts
import app.laststream.core.i18n.Strings
import app.laststream.core.model.CastMember
import app.laststream.core.model.Episode
import app.laststream.core.model.PlayRequest
import app.laststream.core.model.SkipKind
import app.laststream.core.model.SkipSegment
import app.laststream.player.MediaChapter
import app.laststream.player.PlayerState
import app.laststream.ui.design.LsDevice
import app.laststream.ui.design.LsTheme
import app.laststream.ui.design.LsTvWidth
import app.laststream.ui.screens.settings.AppPreferences
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue
import kotlin.test.fail

/**
 * Panneaux et surimpressions du lecteur complet rendus avec les données de la démo : réglages (saut auto, mode nuit,
 * image, karaoké, outils), épisodes, chapitres, dialogues, casting, « Précédemment », marquage, sous-titres en ligne et
 * synchro ; bouton « Passer l'intro », carte « Épisode suivant », karaoké, casting en pause, repères de la barre.
 */
@OptIn(ExperimentalTestApi::class)
class PlayerPanelsRenderTest {
    private val scope = CoroutineScope(Dispatchers.Unconfined)

    /** Graphe de la dernière scène, fourni à la composition comme dans PlayerScreen (le panneau casting lit les visages). */
    private var graph: app.laststream.core.repo.AppGraph = PlayerGraph()

    private class Scene(val ctx: PanelContext, val engine: RecordingEngine, val opened: MutableList<PlayerPanel>, val toasts: MutableList<String>) {
        var closed = 0
    }

    /** Épisode 3 de la série de la démo, en lecture à 100 s : repères, chapitres, casting, sous-titres chargés. */
    private fun scene(series: Boolean = true): Scene {
        Strings.current = Strings.forLanguage("fr")
        val g = PlayerGraph()
        graph = g
        val e = RecordingEngine()
        val req = if (series) PlayRequest(g.series, 1, 3) else PlayRequest(g.movie)
        val session = PlayerSession(e, g, AppPreferences(g.settings), scope, req, lowEnd = false)
        session.start()
        // Après le chargement de la source (qui remet l'état du faux moteur à zéro) : lecture à 100 s.
        e.fake.mutableState.value = PlayerState(positionSec = 100.0, durationSec = 596.0, started = true)
        val x = PlayerExtras(e, g, scope)
        x.onLoad(req) { (1..1).flatMap { g.catalog.episodes("2001", it) } }
        x.onMedia(596.0, listOf(MediaChapter("Opening", 0.0), MediaChapter("Scène du phare", 60.0), MediaChapter("Fin", 500.0)))
        val subs = SubtitleTools(e, g, scope) { LangPrefs(listOf("fr"), null) }
        subs.onLoad(req, "film.mkv")
        val opened = mutableListOf<PlayerPanel>()
        val toasts = mutableListOf<String>()
        lateinit var s: Scene
        val ctx = panelCtx(session, x, subs, e.state.let { st -> mutableStateOf(st.value) }, { opened += it }, { s.closed++ }, { toasts += it })
        s = Scene(ctx, e, opened, toasts)
        return s
    }

    private fun ComposeUiTest.settle(ms: Long = 400) {
        repeat((ms / 50).toInt()) { mainClock.advanceTimeBy(50) }
        waitForIdle()
    }

    private fun ComposeUiTest.has(text: String) = onAllNodes(hasText(text, substring = true, ignoreCase = true)).fetchSemanticsNodes().isNotEmpty()

    private fun ComposeUiTest.expect(text: String) {
        repeat(20) {
            if (has(text)) return
            settle(100)
        }
        fail("« $text » absent")
    }

    private fun ComposeUiTest.tap(text: String) {
        expect(text)
        onAllNodes(hasText(text, substring = true, ignoreCase = true))[0].performClick()
        settle()
    }

    private fun render(device: LsDevice = LsDevice.Desktop, steps: ComposeUiTest.() -> Unit, content: @androidx.compose.runtime.Composable () -> Unit) =
        runDesktopComposeUiTest(1280, 900) {
            mainClock.autoAdvance = false
            setContent {
                androidx.compose.runtime.CompositionLocalProvider(app.laststream.ui.nav.LocalAppGraph provides graph) {
                    LsTheme(device, tvWidth = LsTvWidth.SMALL) { Box(Modifier.size(560.dp, 880.dp)) { content() } }
                }
            }
            settle(600)
            steps()
        }

    @Test
    fun reglagesEtOutils() {
        val s = scene()
        val p = PlayerTexts.current
        render(steps = {
            expect(p.autoSkip)
            expect(p.nightMode)
            expect(p.picture)
            tap(p.pictureFilm)
            assertTrue("picture=Film" in s.engine.calls)
            tap(p.chapters)
            tap(p.dialogSearch)
            tap(p.whoOnScreen)
            tap(p.mark)
            assertEquals(listOf(PlayerPanel.Chapters, PlayerPanel.Dialog, PlayerPanel.Who, PlayerPanel.Mark), s.opened.filter { it != PlayerPanel.Recap })
            tap(p.clip)
            assertTrue(s.toasts.any { it.startsWith(p.clipSaved.substringBefore("{")) }, "extrait annoncé : ${s.toasts}")
        }) { SettingsPanel(s.ctx) }
    }

    @Test
    fun episodesChapitresCastingEtPrecedemment() {
        val s = scene()
        val p = PlayerTexts.current
        var panel by mutableStateOf(PlayerPanel.Episodes)
        render(steps = {
            // Épisodes : l'épisode en cours est coché, un autre se lance et ferme le panneau.
            val episodes = s.ctx.session.episodes
            assertTrue(episodes.size > 3, "épisodes de la saison : $episodes")
            tap("${episodes[0].number}. ${episodes[0].title}")
            assertEquals(1, s.closed)
            panel = PlayerPanel.Chapters
            settle()
            expect("Scène du phare")
            tap("Scène du phare")
            assertEquals(60.0, s.engine.state.value.positionSec)
            panel = PlayerPanel.Who
            settle()
            expect(s.ctx.extras.cast.first().name)
            panel = PlayerPanel.Recap
            settle()
            expect(p.recapLast)
            panel = PlayerPanel.Speed
            settle()
            assertEquals(p.settings, panelTitle(panel))
        }) { if (panel == PlayerPanel.Speed) SettingsPanel(s.ctx) else FeaturePanel(panel, s.ctx) }
    }

    @Test
    fun precedemmentVidePourUnFilm() {
        val s = scene(series = false)
        val p = PlayerTexts.current
        render(steps = {
            expect(p.recapNothing)
        }) { Column { FeaturePanel(PlayerPanel.Recap, s.ctx); FeaturePanel(PlayerPanel.Episodes, s.ctx); FeaturePanel(PlayerPanel.None, s.ctx) } }
    }

    @Test
    fun dialoguesSousTitresEnLigneEtMarquage() {
        val s = scene()
        val p = PlayerTexts.current
        var panel by mutableStateOf(PlayerPanel.Dialog)
        render(steps = {
            onAllNodes(hasSetTextAction())[0].performTextInput("papillon")
            settle()
            tap("Caler")
            onAllNodes(hasSetTextAction())[0].performTextInput("zzzz introuvable")
            settle()
            expect(p.dialogNoResult)
            panel = PlayerPanel.Subtitles
            settle()
            expect(p.onlineSubtitles)
            val before = s.ctx.subs.offset
            tap("+1 s")
            assertEquals(before + 1.0, s.ctx.subs.offset, 0.001)
            tap(p.palRate)
            assertTrue(s.ctx.subs.pal)
            tap(p.syncReset)
            assertEquals(0.0, s.ctx.subs.offset)
            tap("Anglais")
            assertTrue(s.engine.calls.any { it.startsWith("sub-add=") })
            panel = PlayerPanel.Mark
            settle()
            tap(p.credits)
            tap("Maintenant")
            onAllNodes(hasText("+5 s"))[1].performClick()
            settle()
            tap("−1 s")
            tap(p.markSend)
            assertTrue(s.toasts.isNotEmpty(), "repère annoncé")
        }) { FeaturePanel(panel, s.ctx) }
    }

    @Test
    fun dialoguesSansSousTitresEtClavierTv() {
        Strings.current = Strings.forLanguage("fr")
        val g = PlayerGraph()
        val e = RecordingEngine()
        val session = PlayerSession(e, g, AppPreferences(g.settings), scope, PlayRequest(g.movie), lowEnd = false)
        val ctx = panelCtx(session, PlayerExtras(e, g, scope), SubtitleTools(e, g, scope) { LangPrefs(listOf("fr"), null) }, mutableStateOf(PlayerState()), {}, {}, {})
        val p = PlayerTexts.current
        render(LsDevice.Tv, steps = {
            expect(p.dialogNoSubs)
            val keys = onAllNodes(hasText("A"))
            if (keys.fetchSemanticsNodes().isNotEmpty()) keys[0].performClick()
            settle()
        }) { Column { FeaturePanel(PlayerPanel.Dialog, ctx); FeaturePanel(PlayerPanel.Subtitles, ctx) } }
    }

    @Test
    fun surimpressionsDuLecteur() {
        Strings.current = Strings.forLanguage("fr")
        val p = PlayerTexts.current
        var skipped = 0
        var played = 0
        var dismissed = 0
        val focus = mutableListOf<Boolean>()
        var showSkip by mutableStateOf(true)
        val cast = listOf(CastMember("1", "Ana Lima", "Mara"), CastMember("2", "Tom Hale"))
        val segment = SkipSegment(SkipKind.Intro, 10.0, 60.0)
        val episode = Episode(1, 4, "La Lanterne")
        render(steps = {
            tap(SkipLogic.label(segment))
            assertEquals(1, skipped)
            tap(Strings.current.play)
            tap(p.watchCredits)
            assertEquals(1 to 1, played to dismissed)
            expect("Ana Lima")
            expect("Mara")
            expect("le monde")
            expect(p.whoOnScreen)
            showSkip = false
            settle()
        }) {
            Column {
                if (showSkip) SkipButton(segment, { skipped++ }, { focus += it }, grabFocus = true)
                NextEpisodeCard(episode, NextCard(true, countdown = 5, ratio = 0.5f), { played++ }, { dismissed++ })
                NextEpisodeCard(episode, NextCard(true), {}, {})
                KaraokeOverlay(KaraokeLine(listOf("Bonjour", "le", "monde"), lit = 1, partial = 0.5f, translation = "Hello world"))
                KaraokeOverlay(null)
                PauseCast(cast)
                Canvas(Modifier.fillMaxWidth().height(8.dp)) {
                    drawSeekMarks(listOf(SeekMark(SkipKind.Intro, 0.1f, 0.2f), SeekMark(null, 0.5f, 0.5f)), 0f, 8f, Color.White, Color.Gray)
                }
                Box(Modifier.size(40.dp).panelRing(true))
                Box(Modifier.size(40.dp).panelRing(false))
            }
        }
    }

    @Test
    fun repliqueKaraokeColoreeMotAMot() {
        val said = Color.Red
        val current = Color.White
        val later = Color.Gray
        val text = karaokeText(KaraokeLine(listOf("a", "b", "c", "d"), lit = 1, partial = 0.5f, translation = null), said, current, later)
        assertEquals("a b c d", text.text)
        assertEquals(listOf(said, current, later, later), text.spanStyles.map { (it.item as SpanStyle).color })
        val early = karaokeText(KaraokeLine(listOf("a", "b"), lit = 0, partial = 0.1f, translation = null), said, current, later)
        assertEquals(listOf(later, later), early.spanStyles.map { it.item.color })
    }
}
