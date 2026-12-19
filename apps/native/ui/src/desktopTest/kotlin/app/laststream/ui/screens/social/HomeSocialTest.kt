package app.laststream.ui.screens.social

import androidx.compose.foundation.layout.Column
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.ComposeUiTest
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.runDesktopComposeUiTest
import app.laststream.core.i18n.SocialStrings
import app.laststream.core.i18n.Strings
import app.laststream.core.model.Evening
import app.laststream.core.model.EveningGuest
import app.laststream.core.model.EveningResponse
import app.laststream.core.model.Friend
import app.laststream.core.model.FriendWatch
import app.laststream.core.model.FriendWatching
import app.laststream.core.model.Handle
import app.laststream.core.model.MediaType
import app.laststream.core.model.PresenceStatus
import app.laststream.core.model.TitleSummary
import app.laststream.ui.design.LsDevice
import app.laststream.ui.design.LsTheme
import app.laststream.ui.nav.LocalAppGraph
import app.laststream.ui.nav.LocalNavigator
import app.laststream.ui.nav.Route
import app.laststream.ui.screens.FakeNavigator
import app.laststream.ui.screens.ScreenGraph
import app.laststream.ui.shell.rememberFocusMemory
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue
import kotlin.test.fail

/** Sections sociales de l'accueil (homeSocialNow.ts, homeSocialRows.ts) : modèle pur et rendu avec la démo. */
@OptIn(ExperimentalTestApi::class)
class HomeSocialTest {
    private val fr = SocialStrings.forCode("fr")
    private val en = SocialStrings.forCode("en")
    private val dune = TitleSummary("1", MediaType.Movie, "Dune")
    private val show = TitleSummary("2", MediaType.Series, "Severance")

    private fun friend(name: String, status: PresenceStatus = PresenceStatus.Online, watching: FriendWatching? = null, muted: Boolean = false) =
        Friend(name.lowercase(), Handle(name, "AB12"), "#123456", status, watching = watching, muted = muted)

    @Test
    fun leModeleMaintenantTrieRegardeEtEnLigne() {
        val w = FriendWatching(dune, positionSec = 30.0, durationSec = 60.0)
        val m = nowModel(
            listOf(
                friend("Léa", watching = w), friend("Sam"), friend("Malo", PresenceStatus.Offline),
                friend("Zoé", muted = true, watching = w), friend("Off", PresenceStatus.Offline, watching = w),
            ),
        )
        assertEquals(listOf("Léa"), m.watching.map { it.displayName })
        assertEquals(listOf("Sam"), m.online.map { it.displayName })
        assertEquals("1 regarde · 1 en ligne", nowCountLine(m, fr))
        assertEquals("2 regardent", nowCountLine(NowModel(List(2) { friend("A", watching = w) }, emptyList()), fr))
        assertEquals("", nowCountLine(NowModel(emptyList(), emptyList()), fr))
        assertTrue(NowModel(emptyList(), emptyList()).isEmpty)
        assertEquals(NOW_MAX, nowModel(List(12) { friend("F$it", watching = w) }).watching.size)
        assertEquals("Dune", watchingSub(w))
        assertEquals("Severance · S01E02", watchingSub(FriendWatching(show, season = 1, episode = 2)))
    }

    @Test
    fun lesNomsEtLaCarteEnLigne() {
        val names = listOf("Inès", "Sam", "Malo", "Léo", "Zoé").map { friend(it) }
        assertEquals("", namesList(emptyList(), fr))
        assertEquals("Inès", namesList(names.take(1), fr))
        assertEquals("Inès et Sam", namesList(names.take(2), fr))
        assertEquals("Inès, Sam et Malo", namesList(names.take(3), fr))
        assertEquals("Inès, Sam et 3 autres", namesList(names, fr))
        assertEquals("Inès is online", onlineLine(names.take(1), en))
        assertEquals("Inès et Sam sont en ligne", onlineLine(names.take(2), fr))
    }

    @Test
    fun lAvancementEtLaLigneDesAffiches() {
        assertEquals(0, progressPct(10.0, null))
        assertEquals(0, progressPct(10.0, 0.0))
        assertEquals(50, progressPct(30.0, 60.0))
        assertEquals(100, progressPct(90.0, 60.0))
        assertEquals(0, progressPct(null, 60.0))
        val f = friend("Léa")
        val live = FriendWatch(f, show, 0, season = 1, episode = 2, positionSec = 24.0, durationSec = 60.0, live = true)
        assertEquals("S1·E2 · 40 %", watchMeta(live, fr))
        assertEquals("Léa : Severance, S1·E2, en cours", watchLabel(live, fr))
        val done = FriendWatch(f, dune, 0, finished = true)
        assertEquals(100, watchPct(done))
        assertEquals("Terminé", watchMeta(done, fr))
        assertEquals("Léa : Dune", watchLabel(done, fr))
        assertEquals("", watchMeta(FriendWatch(f, dune, 0), fr))
        assertEquals(listOf(done), watchingItems(listOf(live, done), skipLive = true))
        assertEquals(2, watchingItems(listOf(live, done), skipLive = false).size)
        assertEquals(WATCH_MAX, watchingItems(List(20) { done }, skipLive = false).size)
    }

    @Test
    fun lesSoireesAVenirEtLaTeinte() {
        val g = EveningGuest("a", "A", "#111111", EveningResponse.Yes)
        val e1 = Evening("1", "A", 2_000, "Europe/Paris", "h", "Hugo", "#000000", isHost = false, guests = listOf(g, g.copy(pid = "b")))
        val e2 = e1.copy(id = "2", startsAt = 1_500, hostName = "", guests = listOf(g))
        val old = e1.copy(id = "3", startsAt = 500)
        val off = e1.copy(id = "4", cancelled = true)
        assertEquals(listOf("2", "1"), upcomingEvenings(listOf(e1, old, off, e2), now = 1_000).map { it.id })
        assertEquals("Proposée par Hugo. 2 confirmés.", eveningSub(e1, fr))
        assertEquals("1 confirmé.", eveningSub(e2, fr))
        assertEquals("", eveningSub(e2.copy(guests = emptyList()), fr))
        val quote = recoQuote(app.laststream.core.model.FriendReco(friend("Hugo"), dune, "Culte", 0), androidx.compose.ui.graphics.Color.White)
        assertEquals("Hugo — « Culte »", quote.text)
        assertEquals(1, quote.spanStyles.size)
        assertEquals(tintOf("Dune"), tintOf("Dune"))
        assertTrue(listOf("", "Dune", "Severance", "Ça").all { tintOf(it) != 0L })
    }

    private fun ComposeUiTest.settle(ms: Long = 400) = repeat((ms / 50).toInt()) {
        mainClock.advanceTimeBy(50)
        Thread.sleep(5)
    }

    private fun ComposeUiTest.has(text: String) = onAllNodes(hasText(text, substring = true)).fetchSemanticsNodes().isNotEmpty()

    private fun ComposeUiTest.expect(text: String) {
        repeat(30) {
            if (has(text)) return
            settle(100)
        }
        val shown = onAllNodes(hasText("", substring = true), useUnmergedTree = true).fetchSemanticsNodes()
            .mapNotNull { it.config.getOrNull(SemanticsProperties.Text)?.joinToString() }
        fail("« $text » absent ; affiché : ${shown.takeLast(80)}")
    }

    private fun ComposeUiTest.tap(text: String) {
        expect(text)
        onAllNodes(hasText(text, substring = true))[0].performClick()
        settle()
    }

    private fun scene(device: LsDevice, nav: FakeNavigator, content: @Composable () -> Unit, steps: ComposeUiTest.() -> Unit) {
        Strings.current = Strings.forLanguage("fr")
        runDesktopComposeUiTest(1440, 1400) {
            mainClock.autoAdvance = false
            setContent {
                LsTheme(device) {
                    CompositionLocalProvider(LocalAppGraph provides ScreenGraph(null), LocalNavigator provides nav) { content() }
                }
            }
            settle(1200)
            steps()
        }
    }

    @Test
    fun lesSectionsSocialesDeLAccueil() {
        val nav = FakeNavigator()
        scene(LsDevice.Desktop, nav, content = {
            val memory = rememberFocusMemory()
            Column {
                HomeSocialNow(memory)
                HomeSocialRows(memory)
            }
        }) {
            expect("Avec tes amis, maintenant")
            expect("1 regarde")
            expect("EN TRAIN DE REGARDER")
            tap("Rejoindre Camille")
            expect("Demande envoyée à Camille")
            tap("Regarder seul")
            assertTrue(nav.history.any { it is Route.Detail })
            expect("sont en ligne")
            expect("Ensemble, ce soir")
            expect("Proposée par Hugo.")
            tap("Je viens")
            expect("Rien de prévu ?")
            expect("Ce que regardent tes amis")
            expect("Terminé")
            expect("Coups de cœur de tes amis")
            expect("Drôle et tendre")
            tap("Tout voir dans Ensemble")
            assertTrue(Route.Ensemble in nav.history)
            tap("Lancer une soirée")
            settle(600)
        }
    }

    @Test
    fun enTvLaRangeeMaintenantResteLaSeuleVueDesAmis() {
        val nav = FakeNavigator()
        scene(LsDevice.Tv, nav, content = { HomeSocialNow(rememberFocusMemory()) }) {
            expect("Avec tes amis, maintenant")
            expect("Rejoindre Camille")
        }
    }
}
