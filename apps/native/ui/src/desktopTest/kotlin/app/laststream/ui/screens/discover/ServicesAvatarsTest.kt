package app.laststream.ui.screens.discover

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.SemanticsPropertyKey
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.ComposeUiTest
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.performSemanticsAction
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performMouseInput
import androidx.compose.ui.test.runDesktopComposeUiTest
import androidx.compose.ui.unit.dp
import app.laststream.core.i18n.Strings
import app.laststream.core.model.Collections
import app.laststream.core.model.HomeRow
import app.laststream.core.model.RowStyle
import app.laststream.core.model.StreamingService
import app.laststream.ui.design.LsAnimatedImage
import app.laststream.ui.design.LsAvatar
import app.laststream.ui.design.LsDevice
import app.laststream.ui.design.LsTheme
import app.laststream.ui.design.SkiaFrames
import app.laststream.ui.design.frameDelayMs
import app.laststream.ui.nav.LocalAppGraph
import app.laststream.ui.nav.LocalNavigator
import app.laststream.ui.nav.Route
import app.laststream.ui.screens.FakeNavigator
import app.laststream.ui.screens.ScreenGraph
import app.laststream.ui.screens.home.HomeScreen
import app.laststream.ui.screens.home.splitAfterTop
import app.laststream.ui.screens.social.FriendAvatar
import app.laststream.ui.screens.social.FriendProfileScreen
import app.laststream.ui.screens.social.FriendsScreen
import app.laststream.ui.screens.streaming.HomeChannelRows
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNotEquals
import kotlin.test.assertTrue
import kotlin.test.fail

/**
 * Retours de gregoire (phase 3) : avatars illustrés des amis, retour de la fiche d'un ami, tuiles et pages des services
 * de streaming (logos, GIF des collections), rangées Streaming et collections de l'accueil.
 */
@OptIn(ExperimentalTestApi::class)
class ServicesAvatarsTest {
    /** GIF de 4×4 en deux images (rouge 50 ms, bleu 10 ms → 100 ms). */
    private val gif = ("47494638396104000400810000ff000000000000000000000021ff0b4e45545343415045322e30030100000021f904000500" +
        "00002c00000000040004000008090001081c48b02080800021f90401010001002c0000000004000400810000ff000000000000000000080900" +
        "01081c48b0208080003b").chunked(2).map { it.toInt(16).toByte() }.toByteArray()

    private fun scene(device: LsDevice = LsDevice.Desktop, nav: FakeNavigator = FakeNavigator(), graph: ScreenGraph = ScreenGraph(null), content: @Composable () -> Unit, steps: ComposeUiTest.() -> Unit) {
        Strings.current = Strings.forLanguage("fr")
        runDesktopComposeUiTest(1440, 900) {
            mainClock.autoAdvance = false
            setContent {
                LsTheme(device) {
                    CompositionLocalProvider(LocalAppGraph provides graph, LocalNavigator provides nav) { content() }
                }
            }
            settle(1200)
            steps()
        }
    }

    private fun ComposeUiTest.settle(ms: Long = 400) {
        repeat((ms / 50).toInt()) {
            mainClock.advanceTimeBy(50)
            Thread.sleep(5)
        }
    }

    private fun clickLabel(text: String) = SemanticsMatcher("clic $text") { it.config.getOrNull(SemanticsActions.OnClick)?.label?.contains(text) == true }

    private fun ComposeUiTest.has(text: String) =
        onAllNodes(hasText(text, substring = true)).fetchSemanticsNodes().isNotEmpty() ||
            onAllNodes(clickLabel(text)).fetchSemanticsNodes().isNotEmpty() ||
            onAllNodes(hasContentDescription(text, substring = true)).fetchSemanticsNodes().isNotEmpty()

    private fun ComposeUiTest.expect(text: String) {
        repeat(40) {
            if (has(text)) return
            settle(100)
        }
        val shown = onAllNodes(hasText("", substring = true), useUnmergedTree = true).fetchSemanticsNodes()
            .mapNotNull { it.config.getOrNull(SemanticsProperties.Text)?.joinToString() }
        fail("« $text » absent ; affiché : ${shown.takeLast(60)}")
    }

    /**
     * Fait défiler la liste verticale la plus large (la page, pas le rail d'amis) par pas de 500 px vers le bas puis vers le
     * haut jusqu'au texte (rangées paresseuses de l'accueil) ; [sideways] : fait aussi défiler les rangées horizontales.
     */
    private fun ComposeUiTest.reveal(text: String, sideways: Boolean = false) {
        fun scroll(axis: SemanticsPropertyKey<*>, dx: Float, dy: Float, widest: Boolean): Boolean {
            val matcher = SemanticsMatcher.keyIsDefined(axis) and SemanticsMatcher.keyIsDefined(SemanticsActions.ScrollBy)
            val nodes = onAllNodes(matcher).fetchSemanticsNodes()
            if (nodes.isEmpty()) return false
            val order = if (widest) listOf(nodes.indices.maxBy { nodes[it].boundsInRoot.width }) else nodes.indices.toList()
            order.forEach { i -> runCatching { onAllNodes(matcher)[i].performSemanticsAction(SemanticsActions.ScrollBy) { it(dx, dy) } } }
            settle(200)
            return true
        }
        for (dy in listOf(500f, -500f)) {
            repeat(40) {
                if (has(text)) return
                if (sideways) repeat(6) { if (!has(text)) scroll(SemanticsProperties.HorizontalScrollAxisRange, 1500f, 0f, widest = false) }
                if (has(text)) return
                scroll(SemanticsProperties.VerticalScrollAxisRange, 0f, dy, widest = true)
            }
        }
        expect(text)
    }

    private fun ComposeUiTest.tap(text: String) {
        reveal(text)
        val byText = onAllNodes(hasText(text, substring = true))
        val byDesc = onAllNodes(hasContentDescription(text, substring = true))
        val node = when {
            byText.fetchSemanticsNodes().isNotEmpty() -> byText[0]
            byDesc.fetchSemanticsNodes().isNotEmpty() -> byDesc[0]
            else -> onAllNodes(clickLabel(text))[0]
        }
        // Action de clic de la sémantique : le nœud peut être composé hors de la zone visible de la page.
        if (node.fetchSemanticsNode().config.getOrNull(SemanticsActions.OnClick) != null) node.performSemanticsAction(SemanticsActions.OnClick) else node.performClick()
        settle()
    }

    @Test
    fun laFicheDUnAmiAUneFlecheRetour() {
        val nav = FakeNavigator(Route.FriendProfile("f1"))
        scene(nav = nav, content = { FriendProfileScreen("f1") }) {
            expect("Camille")
            tap("Retour")
            assertTrue(Route.Home in nav.history)
        }
    }

    @Test
    fun lesAvatarsDesAmisSAffichent() = scene(content = {
        Column {
            FriendAvatar("Camille", "#7C5CFF", 44.dp, avatar = "col:amiibo-mario:mario")
            FriendAvatar("Hugo", "#19C3A6", 44.dp, avatar = "dicebear:lorelei:Luna")
            LsAvatar("Inès", Color.Red, Modifier.size(30.dp), imageUrl = "file:///absent.png")
            FriendsScreen()
        }
    }) {
        expect("Camille")
        expect("D3M0")
    }

    @Test
    fun laListeEtLaPageDesServices() {
        val nav = FakeNavigator()
        scene(nav = nav, content = { ServicesScreen() }) {
            expect("DISPONIBLES EN FRANCE")
            expect("Canal+")
            tap("Netflix")
            assertTrue(Route.Service("netflix") in nav.history)
        }
        scene(device = LsDevice.Phone, content = { ServicesScreen() }) { expect("Canal+") }
        scene(content = { ServiceScreen("netflix") }) {
            expect("Disponible sur Netflix")
            tap("Séries")
            expect("Top du moment")
        }
    }

    @Test
    fun lAccueilMontreServicesCollectionsEtChaines() {
        val nav = FakeNavigator()
        scene(nav = nav, content = { HomeScreen() }) {
            reveal("En direct maintenant")
            reveal("Nouvelles vidéos de tes chaînes")
            tap("Gérer")
            assertTrue(Route.Streaming in nav.history)
            reveal("Services de streaming")
            tap("Nouveautés par service")
            assertTrue(Route.Services in nav.history)
            val tile = onAllNodes(SemanticsMatcher("clic Netflix") { it.config.getOrNull(SemanticsActions.OnClick)?.label == "Netflix" })[0]
            tile.performMouseInput { moveTo(center) }
            settle(600)
            tile.performClick()
            settle()
            assertTrue(Route.Folder(Collections.serviceFolders(Collections.catalog).first { it.title == "Netflix" }.id) in nav.history)
            reveal("Toutes les collections", sideways = true)
            tap("Toutes les collections")
            assertTrue(Route.Collections() in nav.history)
            val row = Collections.rotatingRows(Collections.catalog, app.laststream.ui.screens.discover.localToday()).first()
            reveal(row.title)
        }
    }

    @Test
    fun lesMesuresDesTuilesEtDeLEnTete() {
        assertEquals(146.dp, serviceTileDims(mobile = false, gridHeight = true).height)
        assertEquals(90.dp, serviceTileDims(mobile = true, gridHeight = true).height)
        assertEquals(101.dp, serviceTileDims(mobile = true, gridHeight = false).height)
        assertEquals(72.dp, servicesHeadDims(mobile = true).logo)
        assertEquals(112.dp, servicesHeadDims(mobile = false).logo)
    }

    @Test
    fun leRailDAmisDeLAccueil() {
        val nav = FakeNavigator()
        scene(nav = nav, content = { HomeScreen() }) {
            tap("Ajouter un ami")
            assertTrue(Route.Friends in nav.history)
            // Le rail (libellé « Camille, … »), pas le bouton « Rejoindre Camille » de « Avec tes amis, maintenant ».
            onAllNodes(SemanticsMatcher("rail Camille") { it.config.getOrNull(SemanticsActions.OnClick)?.label?.startsWith("Camille") == true })[0].performClick()
            settle()
            assertTrue(Route.FriendProfile("f1") in nav.history)
        }
        scene(device = LsDevice.Phone, content = { app.laststream.ui.screens.social.FriendRail(horizontal = true) }) { expect("Hugo") }
    }

    @Test
    fun lesGroupesEtLibellesDuRail() {
        val s = app.laststream.core.i18n.SocialStrings.forCode("fr")
        val f = app.laststream.core.model.Friend("p", app.laststream.core.model.Handle("Léa", "AB12"), "#123456", household = true)
        val w = f.copy(watching = app.laststream.core.model.FriendWatching(app.laststream.core.model.TitleSummary("1", app.laststream.core.model.MediaType.Movie, "Dune")))
        assertEquals("Léa (foyer), hors ligne", app.laststream.ui.screens.social.railLabel(f, app.laststream.core.model.RailGroup.Offline, s))
        assertTrue(app.laststream.ui.screens.social.railLabel(w, app.laststream.core.model.RailGroup.Watching, s).endsWith("Dune"))
        val groups = mapOf(app.laststream.core.model.RailGroup.Online to List(50) { f }, app.laststream.core.model.RailGroup.Offline to emptyList())
        val sections = app.laststream.ui.screens.social.railSections(groups)
        assertEquals(1, sections.size)
        assertEquals(40, sections[0].second.size)
    }

    @Test
    fun sansChaineLAccueilInviteAEnAjouter() {
        val graph = ScreenGraph(null)
        kotlinx.coroutines.runBlocking { graph.streaming.channels.value.forEach { graph.streaming.unfollow(it.p, it.id) } }
        val nav = FakeNavigator()
        scene(nav = nav, graph = graph, content = { HomeChannelRows(kid = false) }) {
            expect("Tes chaînes YouTube et Twitch")
            tap("Ajouter des chaînes")
            assertTrue(Route.Streaming in nav.history)
        }
    }

    @Test
    fun lesTuilesDeCollectionEtDeService() = scene(content = {
        Column {
            val f = Collections.serviceFolders(Collections.catalog).first()
            CollectionTile(f.copy(cover = null, logo = null), {}, Modifier.size(300.dp, 170.dp))
            CollectionTile(f.copy(cover = null), {}, Modifier.size(300.dp, 170.dp))
            CollectionTile(f, {}, Modifier.size(300.dp, 170.dp))
            ServiceTile(StreamingService("x", "Service X", "#123456", true, emptyList()), {})
            ServiceTile(StreamingService("y", "Service Y", "#654321", false, emptyList(), "file:///absent.png"), {}, width = 200.dp)
            LsAnimatedImage(gif, Modifier.size(40.dp))
            LsAnimatedImage(byteArrayOf(1, 2, 3), Modifier.size(40.dp))
        }
    }) {
        expect("Service X")
        settle(500)
    }

    @Test
    fun leDecodeurJoueLesImagesDuGif() {
        SkiaFrames(gif).use { frames ->
            assertEquals(2, frames.count)
            assertEquals(50L, frames.durationMs(0))
            assertEquals(100L, frames.durationMs(1))
            assertEquals(4, frames.frame(0).width)
            assertEquals(4, frames.frame(1).height)
        }
        assertEquals(100L, frameDelayMs(null))
        assertEquals(100L, frameDelayMs(5))
        assertEquals(40L, frameDelayMs(40))
    }

    @Test
    fun lesTeintesDUnTitreSontStables() {
        assertEquals(titlePalette("Netflix"), titlePalette("Netflix"))
        assertNotEquals(titlePalette("Netflix"), titlePalette("Disney+"))
        assertEquals(hashTitle("a😀"), hashTitle("a😀"))
        assertEquals(2166136261L, hashTitle(""))
    }

    @Test
    fun lesServicesSuiventLePremierTop10CommeSurLeWeb() {
        fun row(id: String, style: RowStyle = RowStyle.Posters) = HomeRow(id, id, emptyList(), style)
        val rows = listOf(row("films"), row("series"), row("libres"), row("top", RowStyle.Top10), row("cinema"))
        val (head, tail) = splitAfterTop(rows)
        assertEquals(listOf("films", "series", "libres", "top"), head.map { it.id })
        assertEquals(listOf("cinema"), tail.map { it.id })
        val noTop = splitAfterTop(rows.filter { it.style != RowStyle.Top10 })
        assertEquals(listOf("films", "series"), noTop.first.map { it.id })
        assertEquals(2, noTop.second.size)
        assertEquals(1, splitAfterTop(listOf(row("seule"))).first.size)
    }
}
