package app.laststream.ui.screens.social

import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.ComposeUiTest
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.hasScrollAction
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.onLast
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollToIndex
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.test.performTextReplacement
import androidx.compose.ui.test.runDesktopComposeUiTest
import app.laststream.core.demo.DEMO_ROOM_ID
import app.laststream.core.demo.DemoGraph
import app.laststream.core.i18n.ForumStrings
import app.laststream.core.i18n.SocialStrings
import app.laststream.core.i18n.Strings
import app.laststream.core.model.ActivityEntry
import app.laststream.core.model.ActivityKind
import app.laststream.core.model.ForumRole
import app.laststream.core.model.Friend
import app.laststream.core.model.FriendWatching
import app.laststream.core.model.FriendsSnapshot
import app.laststream.core.model.Handle
import app.laststream.core.model.MediaType
import app.laststream.core.model.PartyParticipant
import app.laststream.core.model.PartyState
import app.laststream.core.model.PrepStatus
import app.laststream.core.model.PresenceStatus
import app.laststream.core.model.TitleSummary
import app.laststream.player.PlayerState
import app.laststream.ui.design.LsDevice
import app.laststream.ui.design.LsTheme
import app.laststream.ui.design.LsTvWidth
import app.laststream.ui.nav.LocalAppGraph
import app.laststream.ui.nav.LocalNavigator
import app.laststream.ui.nav.Route
import app.laststream.ui.screens.FakeNavigator
import app.laststream.ui.screens.FakePlayerEngine
import app.laststream.ui.screens.ScreenGraph
import app.laststream.ui.screens.player.LocalPlayerEngineFactory
import app.laststream.ui.screens.player.LocalWindowControls
import app.laststream.ui.screens.player.WindowControls
import app.laststream.ui.screens.social.party.PartyScreen
import app.laststream.ui.screens.social.party.computeSyncSummary
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue
import kotlin.test.fail

@OptIn(ExperimentalTestApi::class)
class SocialForumPartyTest {

    private fun scene(
        nav: FakeNavigator = FakeNavigator(),
        engine: FakePlayerEngine = FakePlayerEngine(),
        dev: LsDevice = LsDevice.Desktop,
        content: @Composable () -> Unit,
        steps: ComposeUiTest.() -> Unit,
    ) {
        Strings.current = Strings.forLanguage("fr")
        runDesktopComposeUiTest(1440, 900) {
            mainClock.autoAdvance = false
            setContent {
                LsTheme(dev, tvWidth = LsTvWidth.SMALL) {
                    CompositionLocalProvider(
                        LocalAppGraph provides DemoGraph(simulate = false),
                        LocalNavigator provides nav,
                        LocalPlayerEngineFactory provides { engine },
                        LocalWindowControls provides object : WindowControls {
                            override val isFullscreen = false
                            override fun toggleFullscreen() {}
                        },
                    ) { content() }
                }
            }
            settle(1000)
            steps()
        }
    }

    private fun ComposeUiTest.settle(ms: Long = 350) {
        repeat((ms / 50).toInt().coerceAtLeast(1)) {
            mainClock.advanceTimeBy(50)
            Thread.sleep(4)
        }
    }

    private fun ComposeUiTest.has(text: String) =
        onAllNodes(hasText(text, substring = true)).fetchSemanticsNodes().isNotEmpty()

    private fun ComposeUiTest.expect(text: String) {
        repeat(25) {
            if (has(text)) return
            settle(100)
        }
        val shown = onAllNodes(hasText("", substring = true), useUnmergedTree = true).fetchSemanticsNodes()
            .mapNotNull { it.config.getOrNull(SemanticsProperties.Text)?.joinToString() }
        fail("« $text » absent ; affiché : ${shown.takeLast(60)}")
    }

    private fun ComposeUiTest.tap(text: String, exact: Boolean = false, last: Boolean = false) {
        expect(text)
        val nodes = onAllNodes(hasText(text, substring = !exact))
        (if (last) nodes.onLast() else nodes[0]).performClick()
        settle()
    }

    // ---------- Pure logic unit tests ----------

    @Test
    fun forumMarkdownAndValidation() {
        val fs = ForumStrings.forCode("fr")
        assertEquals(emptyList(), parseForumMarkdown("   "))
        val blocks = parseForumMarkdown("Un **gras** et [lien](https://laststream.app) et ||secret||\n\n> Citation **forte**")
        assertEquals(2, blocks.size)
        val p = blocks[0] as ForumBlock.Paragraph
        assertTrue(p.segments.any { it is ForumInline.Bold && it.text == "gras" })
        assertTrue(p.segments.any { it is ForumInline.Link && it.label == "lien" && it.url == "https://laststream.app" })
        assertTrue(p.segments.any { it is ForumInline.Spoiler && it.text == "secret" })
        val q = blocks[1] as ForumBlock.Quote
        assertTrue(q.segments.any { it is ForumInline.Bold && it.text == "forte" })

        assertTrue(validateTopicInput("Bon titre", "Contenu"))
        assertFalse(validateTopicInput("ab", "Contenu"))
        assertFalse(validateTopicInput("Bon titre", "   "))
        assertEquals("1 réponse", repliesLabel(1, fs))
        assertEquals("3 réponses", repliesLabel(3, fs))
        assertEquals("Équipe", roleBadgeLabel(ForumRole.Owner, fs))
        assertEquals("Modération", roleBadgeLabel(ForumRole.Mod, fs))
        assertNull(roleBadgeLabel(ForumRole.Member, fs))
    }

    @Test
    fun socialWallAndLiveRailPureHelpers() {
        val s = SocialStrings.forCode("fr")
        val fs = ForumStrings.forCode("fr")
        val t1 = TitleSummary("1", MediaType.Movie, "Sintel")
        val fLive = Friend("f1", Handle("Camille", "7KQ2"), "#7C5CFF", PresenceStatus.Online, watching = FriendWatching(t1))
        val fCustom = Friend("f2", Handle("Hugo", "M4XP"), "#19C3A6", PresenceStatus.Online, statusEmoji = "🍿", statusText = "Soirée")
        val fOnline = Friend("f3", Handle("Inès", "R9TB"), "#FFB020", PresenceStatus.Online)
        val fAway = Friend("f4", Handle("Yann", "2HJD"), "#E5484D", PresenceStatus.Away)
        val fOff = Friend("f5", Handle("Léa", "W8NC"), "#4ADE80", PresenceStatus.Offline, lastSeen = 1000L)
        val fOffNoSeen = Friend("f6", Handle("Tom", "W8ND"), "#4ADE80", PresenceStatus.Offline)

        val emptySnap = FriendsSnapshot()
        assertEquals(s.noFriends, wallSubtitle(emptySnap, fs, s))
        assertTrue(liveStripSubtitle(emptySnap, s).contains("0"))

        val offOnly = FriendsSnapshot(friends = listOf(fOff))
        assertTrue(wallSubtitle(offOnly, fs, s).contains("personne en ligne"))

        val snap = FriendsSnapshot(friends = listOf(fLive, fCustom, fOnline, fAway, fOff, fOffNoSeen))
        assertEquals("4 en ligne sur 6", wallSubtitle(snap, fs, s))
        val split = splitWallFriends(snap)
        assertEquals(4, split.online.size)
        assertEquals(2, split.offline.size)
        assertEquals(6, liveRailFriends(snap).size)

        assertTrue(wallTileLine(fLive, s, fs, 5000L).contains("Sintel"))
        assertEquals("🍿 Soirée", wallTileLine(fCustom, s, fs, 5000L))
        assertEquals(fs.available, wallTileLine(fOnline, s, fs, 5000L))
        assertEquals(s.statusAway, wallTileLine(fAway, s, fs, 5000L))
        assertTrue(wallTileLine(fOff, s, fs, 120_000L).contains(s.statusOffline))
        assertEquals(s.statusOffline, wallTileLine(fOffNoSeen, s, fs, 5000L))

        val r1 = toggleActivityReaction(emptyMap(), "a1", "🔥")
        assertEquals(setOf("🔥"), r1["a1"])
        assertTrue(toggleActivityReaction(r1, "a1", "🔥").isEmpty())

        val eStart = ActivityEntry("a1", "f1", "Camille", "#7C5CFF", ActivityKind.Started, t1, 1000L)
        val eRate = ActivityEntry("a2", "f1", "Camille", "#7C5CFF", ActivityKind.Rated, t1, 1000L, rating = 4.5)
        assertEquals(s.joinRoomShort, activityActionLabel(eStart, fs, s))
        assertEquals(fs.viewDetail, activityActionLabel(eRate, fs, s))
    }

    @Test
    fun friendLibraryFilterAndCompatibilityPureHelpers() {
        val fs = ForumStrings.forCode("fr")
        val m1 = TitleSummary("1", MediaType.Movie, "Alpha")
        val m2 = TitleSummary("2", MediaType.Movie, "Zeta")
        val s1 = TitleSummary("3", MediaType.Series, "Beta Show")
        val all = listOf(m2, m1, s1)

        assertEquals(listOf("1", "3", "2"), filterFriendLibrary(all, FriendLibraryQuery(sort = FriendLibrarySort.Az), emptySet(), emptySet()).map { it.id })
        assertEquals(listOf("2", "3", "1"), filterFriendLibrary(all, FriendLibraryQuery(sort = FriendLibrarySort.Za), emptySet(), emptySet()).map { it.id })
        assertEquals(listOf("3"), filterFriendLibrary(all, FriendLibraryQuery(type = FriendLibraryTypeFilter.Series), emptySet(), emptySet()).map { it.id })
        assertEquals(listOf("2", "1"), filterFriendLibrary(all, FriendLibraryQuery(type = FriendLibraryTypeFilter.Movies), emptySet(), emptySet()).map { it.id })
        assertEquals(listOf("1"), filterFriendLibrary(all, FriendLibraryQuery(search = "alp"), emptySet(), emptySet()).map { it.id })
        assertEquals(listOf("1"), filterFriendLibrary(all, FriendLibraryQuery(mode = FriendLibraryMode.Common), setOf("1"), emptySet()).map { it.id })
        assertEquals(listOf("2", "3"), filterFriendLibrary(all, FriendLibraryQuery(mode = FriendLibraryMode.Unseen), emptySet(), setOf("1")).map { it.id })

        val compat = computeTasteCompatibility(listOf(m1, m2), listOf(m1, s1))
        assertEquals(33, compat.scorePct)
        assertEquals(listOf(m1), compat.common)
        assertEquals(listOf(m2), compat.toDiscover)
        assertEquals(0, computeTasteCompatibility(emptyList(), emptyList()).scorePct)

        FriendProfileTab.entries.forEach { assertTrue(friendProfileTabLabel(it, fs).isNotEmpty()) }
    }

    @Test
    fun partySyncSummaryPureHelper() {
        val fs = ForumStrings.forCode("fr")
        val okState = PartyState("r1", participants = listOf(PartyParticipant("A", "#7C5CFF", ready = true, status = PrepStatus.Ready)))
        assertTrue(computeSyncSummary(okState, 120L, fs).ok)
        val drift = computeSyncSummary(okState, 650L, fs)
        assertFalse(drift.ok)
        assertTrue(drift.label.contains("650"))
        val buf = computeSyncSummary(okState.copy(waitingFor = listOf("Hugo")), 0L, fs)
        assertFalse(buf.ok)
        assertEquals(fs.syncBuffering, buf.label)
        val bufPart = computeSyncSummary(PartyState("r1", participants = listOf(PartyParticipant("B", "#7C5CFF", status = PrepStatus.Buffering))), 0L, fs)
        assertFalse(bufPart.ok)
    }

    // ---------- Compose UI tests ----------

    @Test
    fun friendsWallAndLiveStripUi() {
        val nav = FakeNavigator()
        scene(nav, content = { FriendsWallScreen() }) {
            expect("Mur d’amis")
            expect("Camille")
            expect("EN DIRECT")
            onAllNodes(hasSetTextAction())[0].performTextInput("invalide")
            tap("Ajouter", exact = true)
            expect("Pseudo invalide")
            onAllNodes(hasSetTextAction())[0].performTextReplacement("Nora#AB23")
            tap("Ajouter", exact = true)
            expect("Demande envoyée")
            tap("Accepter", exact = true)
            onAllNodes(hasScrollAction())[0].performScrollToIndex(8)
            settle(400)
            expect("Sur ce compte")
            tap("❤️")
            onAllNodes(hasScrollAction())[0].performScrollToIndex(0)
            settle(400)
            tap("Rejoindre Camille")
            assertTrue(nav.history.any { it is Route.Detail })
        }
        val nav2 = FakeNavigator()
        scene(nav2, content = { HomeSocialLiveStrip() }) {
            expect("Activité en direct")
            tap("Mur d’amis")
            assertTrue(Route.FriendsWall in nav2.history)
        }
    }

    @Test
    fun friendProfileEnrichedTabsUi() = scene(content = { FriendProfileScreen("f1") }) {
        expect("Camille")
        expect("Activité")
        tap("Bibliothèque", exact = true)
        expect("Ma liste")
        tap("Films", exact = true)
        tap("A → Z", exact = true)
        tap("Vus", exact = true)
        tap("Coups de cœur", exact = true)
        tap("Notes & avis", exact = true)
        expect("Note masquée")
        tap("Note masquée")
        expect("retournement final")
        tap("Compatibilité", exact = true)
        expect("Compatibilité de goûts")
    }

    @Test
    fun forumScreenNavigationMarkdownAndCreationUi() = scene(content = { ForumScreen() }) {
        expect("Communauté")
        expect("Catégories")
        expect("Cinéma & Séries")
        // Search
        onAllNodes(hasSetTextAction())[0].performTextInput("spoiler")
        tap("Résultats", exact = true)
        expect("Vos meilleures découvertes SF")
        // Open category
        tap("Cinéma & Séries")
        expect("Vos meilleures découvertes SF")
        // Open topic and reveal spoiler + react + reply
        tap("Vos meilleures découvertes SF")
        expect("Spoiler masqué")
        tap("Spoiler masqué")
        expect("son propre ami")
        tap("👍")
        onAllNodes(hasSetTextAction())[0].performTextInput("Super **film** !")
        tap("Aperçu", exact = true)
        tap("Écrire", exact = true)
        tap("Répondre", exact = true)
        expect("Super")
    }

    @Test
    fun forumNewTopicComposerUi() = scene(content = { ForumScreen() }) {
        expect("Communauté")
        tap("Nouveau sujet", exact = true)
        expect("Publier")
        tap("Publier", exact = true)
        expect("Vérifie le titre")
        onAllNodes(hasSetTextAction())[0].performTextInput("Mon sujet test")
        onAllNodes(hasSetTextAction())[1].performTextInput("Contenu **gras** et ||cache||")
        tap("Aperçu", exact = true)
        expect("Spoiler masqué")
        tap("Écrire", exact = true)
        tap("Publier", exact = true)
        expect("Mon sujet test")
    }

    @Test
    fun partyLobbyTitlePickerQuickInviteAndPlayerOverlayUi() {
        val engine = FakePlayerEngine(PlayerState(tracks = FakePlayerEngine.TRACKS))
        scene(engine = engine, content = { PartyScreen(DEMO_ROOM_ID) }) {
            expect("Inviter en 1 clic")
            tap("Camille", exact = false)
            expect("Invité ✓")
            tap("Changer de titre", exact = true)
            settle(400)
            expect("Big Buck Bunny")
            tap("Big Buck Bunny")
            settle(300)
            tap("Rejoindre la lecture", exact = true)
            settle(2000)
            expect("en salle")
            tap("en salle")
            expect("ms")
            tap("Afficher la discussion")
            onAllNodes(hasSetTextAction())[0].performTextInput("Génial !")
            tap("Envoyer", exact = true)
            expect("Génial !")
            tap("👍")
        }
    }
}
