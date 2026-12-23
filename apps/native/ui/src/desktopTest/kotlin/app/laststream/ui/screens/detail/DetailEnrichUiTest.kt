package app.laststream.ui.screens.detail

import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.ComposeUiTest
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.onAllNodesWithContentDescription
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onFirst
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performSemanticsAction
import androidx.compose.ui.test.runDesktopComposeUiTest
import app.laststream.core.demo.DemoGraph
import app.laststream.core.i18n.Strings
import app.laststream.core.model.Friend
import app.laststream.core.model.FriendsSnapshot
import app.laststream.core.model.Handle
import app.laststream.core.model.MediaType
import app.laststream.core.model.PresenceStatus
import app.laststream.core.model.TitleSummary
import app.laststream.core.repo.AppGraph
import app.laststream.core.repo.SocialRepository
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.runBlocking
import app.laststream.ui.design.LsDevice
import app.laststream.ui.design.LsTheme
import app.laststream.ui.nav.LocalAppGraph
import app.laststream.ui.nav.LocalNavigator
import app.laststream.ui.nav.Route
import app.laststream.ui.screens.FakeNavigator
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue

@OptIn(ExperimentalTestApi::class)
class DetailEnrichUiTest {
    private fun ComposeUiTest.until(label: String = "", timeoutMs: Int = 6000, cond: () -> Boolean) {
        var waited = 0
        while (!cond() && waited < timeoutMs) {
            mainClock.advanceTimeBy(50)
            Thread.sleep(5)
            waited += 50
        }
        assertTrue(cond(), "condition non atteinte : $label")
    }

    private fun ComposeUiTest.hasText(text: String, substring: Boolean = false) =
        onAllNodesWithText(text, substring = substring).fetchSemanticsNodes().isNotEmpty()

    private fun ComposeUiTest.hasDesc(text: String, substring: Boolean = false) =
        onAllNodesWithContentDescription(text, substring = substring).fetchSemanticsNodes().isNotEmpty()

    private fun ComposeUiTest.showDetail(
        graph: AppGraph = DemoGraph(),
        nav: FakeNavigator = FakeNavigator(),
        type: MediaType = MediaType.Movie,
        id: String = "457",
        lang: String = "fr",
    ) {
        Strings.current = Strings.forLanguage(lang)
        mainClock.autoAdvance = false
        setContent {
            LsTheme(LsDevice.Desktop) {
                CompositionLocalProvider(LocalAppGraph provides graph, LocalNavigator provides nav) {
                    DetailScreen(type, id)
                }
            }
        }
    }

    @Test
    fun notationAvisEtReactionsSurLaFiche() = runDesktopComposeUiTest(1280, 800) {
        val graph = DemoGraph()
        // Le compte de démonstration a déjà noté ce titre : la fiche doit partir sans note.
        val title = TitleSummary("457", MediaType.Movie, "Elephants Dream")
        runBlocking { graph.discovery.setRating(title, null) }
        showDetail(graph = graph, type = MediaType.Movie, id = "457")
        until("strip") { hasText("Noter ce titre") }
        onAllNodesWithText("Noter ce titre").onFirst().performClick()
        until("dialog") { hasText("Demi-étoiles") }

        // Choisir 4 étoiles, demi-étoile 4,5, une réaction, puis effacer puis re-choisir et enregistrer
        onAllNodesWithContentDescription("4 étoiles").onFirst().performClick()
        mainClock.advanceTimeBy(100)
        onAllNodesWithText("4,5 ★").onFirst().performClick()
        mainClock.advanceTimeBy(100)
        onAllNodesWithText("♥ Coup de cœur").onFirst().performClick()
        mainClock.advanceTimeBy(100)
        onAllNodesWithText("Effacer").onFirst().performClick()
        mainClock.advanceTimeBy(100)
        onAllNodesWithText("3,5 ★").onFirst().performClick()
        mainClock.advanceTimeBy(100)
        onAllNodesWithText("★ Captivant").onFirst().performClick()
        mainClock.advanceTimeBy(100)
        onAllNodesWithText("Enregistrer").onFirst().performClick()

        until("saved") { hasText("3,5 / 5", substring = true) }
        val stored = DetailRatingStore.load(graph.settings, MediaType.Movie, "457")
        assertEquals(3.5, stored.stars)
        assertTrue("gripping" in stored.reactions)
        until("compte") { runBlocking { graph.discovery.ratings() }.firstOrNull { it.id == title.id }?.rating == 3.5 }
    }

    @Test
    fun partageCopieLienEnvoiAmiEtWatchParty() = runDesktopComposeUiTest(1280, 800) {
        val base = DemoGraph()
        val alice = Friend("p-alice", Handle("Alice", "0001"), "#ff0000", status = PresenceStatus.Online)
        val graph = object : AppGraph by base {
            override val social: SocialRepository = object : SocialRepository by base.social {
                override val friends: StateFlow<FriendsSnapshot> = MutableStateFlow(FriendsSnapshot(friends = listOf(alice)))
            }
        }
        val nav = FakeNavigator()
        showDetail(graph = graph, nav = nav, type = MediaType.Movie, id = "457")
        until("share btn") { hasDesc("Partager") }
        onAllNodesWithContentDescription("Partager").onFirst().performClick()
        until("share dialog") { hasText("Copier le lien") }

        onAllNodesWithText("Copier le lien").onFirst().performClick()
        until("copied") { hasText("Lien copié") }

        // Sélectionner Alice et envoyer
        onAllNodesWithText("Alice").onFirst().performClick()
        mainClock.advanceTimeBy(100)
        onAllNodesWithText("Envoyer (1)").onFirst().performClick()
        until("sent") { hasText("Envoyé à 1 ami") }

        // Rouvrir Partager -> basculer sur Regarder avec… -> planifier une soirée puis lancer une Watch Party
        onAllNodesWithContentDescription("Partager").onFirst().performClick()
        until("share again") { hasText("Regarder avec…") }
        onAllNodesWithText("Regarder avec…").onFirst().performClick()
        until("watch with") { hasText("Planifier une soirée") }
        onAllNodesWithText("Demain").onFirst().performClick()
        mainClock.advanceTimeBy(100)
        onAllNodesWithText("Planifier une soirée").onFirst().performClick()
        until("evening toast") { hasText("Soirée planifiée") }

        // Rouvrir Regarder avec… depuis le bouton rond et lancer une Watch Party avec Alice
        mainClock.advanceTimeBy(350)
        onAllNodesWithContentDescription("Regarder avec…").onFirst().performClick()
        until("watch with 2") { hasText("Inviter") }
        onAllNodesWithText("Inviter").onFirst().performSemanticsAction(SemanticsActions.OnClick)
        until("launch alice") { hasText("Lancer avec Alice") }
        onAllNodesWithText("Lancer avec Alice").onFirst().performSemanticsAction(SemanticsActions.OnClick)
        until("party route") { nav.current is Route.Party }
    }

    private fun ComposeUiTest.openOverflowMenu() {
        until("overflow btn") { hasDesc("Plus d’actions") }
        onAllNodesWithContentDescription("Plus d’actions").onFirst().performSemanticsAction(SemanticsActions.OnClick)
        mainClock.advanceTimeBy(100)
    }

    @Test
    fun pourquoiCeTitreEtMasquerReafficher() = runDesktopComposeUiTest(1280, 800) {
        val graph = DemoGraph()
        showDetail(graph = graph, type = MediaType.Movie, id = "457")
        openOverflowMenu()
        until("why item") { hasText("Pourquoi ce titre ?") }
        onAllNodesWithText("Pourquoi ce titre ?").onFirst().performSemanticsAction(SemanticsActions.OnClick)
        until("why dialog") { hasText("Fermer") }
        onAllNodesWithText("Fermer").onFirst().performSemanticsAction(SemanticsActions.OnClick)
        mainClock.advanceTimeBy(350)

        openOverflowMenu()
        until("hide item") { hasText("Masquer ce titre") }
        onAllNodesWithText("Masquer ce titre").onFirst().performSemanticsAction(SemanticsActions.OnClick)
        until("hide dialog") { hasText("Masquer") }
        onAllNodesWithText("Masquer").onFirst().performSemanticsAction(SemanticsActions.OnClick)
        until("hidden toast") { hasText("Titre masqué de l’accueil") }

        openOverflowMenu()
        until("unhide item") { hasText("Réafficher ce titre") }
        onAllNodesWithText("Réafficher ce titre").onFirst().performSemanticsAction(SemanticsActions.OnClick)
        until("unhide dialog") { hasText("Réafficher") }
        onAllNodesWithText("Réafficher").onFirst().performSemanticsAction(SemanticsActions.OnClick)
        until("unhidden toast") { hasText("Titre réaffiché") }
    }

    @Test
    fun serieRappelVfEtEpisodesEnrichis() = runDesktopComposeUiTest(1280, 900) {
        val graph = DemoGraph()
        showDetail(graph = graph, type = MediaType.Series, id = "demo-s1")
        openOverflowMenu()
        until("vf item") { hasText("Prévenir quand la VF sort") }

        // Activer puis désactiver le rappel VF
        onAllNodesWithText("Prévenir quand la VF sort").onFirst().performSemanticsAction(SemanticsActions.OnClick)
        until("vf dialog") { hasText("Activer l’alerte") }
        onAllNodesWithText("version anglaise").onFirst().performSemanticsAction(SemanticsActions.OnClick)
        mainClock.advanceTimeBy(100)
        onAllNodesWithText("Seulement S1 É1").onFirst().performSemanticsAction(SemanticsActions.OnClick)
        mainClock.advanceTimeBy(100)
        onAllNodesWithText("Activer l’alerte").onFirst().performSemanticsAction(SemanticsActions.OnClick)
        until("vf toast") { hasText("Rappel activé", substring = true) }

        openOverflowMenu()
        until("vf active") { hasText("Rappel VF actif") }
        onAllNodesWithText("Rappel VF actif").onFirst().performSemanticsAction(SemanticsActions.OnClick)
        until("vf turn off") { hasText("Désactiver") }
        onAllNodesWithText("Désactiver").onFirst().performSemanticsAction(SemanticsActions.OnClick)
        until("vf off toast") { hasText("Rappel VF désactivé") }

        // Bouton cliquable vu/non vu directement sur la carte épisode + heure de fin
        until("ep toggle") { hasDesc("Marquer comme vu ·", substring = true) }
        onAllNodesWithContentDescription("Marquer comme vu ·", substring = true).onFirst().performSemanticsAction(SemanticsActions.OnClick)
        until("ep watched") { hasDesc("Marquer comme non vu ·", substring = true) }
    }

    @Test
    fun shareEtWatchWithAvecAmis() = runDesktopComposeUiTest(1280, 800) {
        Strings.current = Strings.forLanguage("fr")
        val title = TitleSummary("42", MediaType.Movie, "Dune", year = 2021)
        val friends = listOf(
            Friend("p1", Handle("Alice", "0001"), "#ff0000", status = PresenceStatus.Online),
            Friend("p2", Handle("Bob", "0002"), "#00ff00", status = PresenceStatus.Offline, favorite = true),
        )
        var sentCount = 0
        var startedCount = 0
        setContent {
            LsTheme(LsDevice.Desktop) {
                DetailShareDialog(
                    visible = true,
                    title = title,
                    friends = friends,
                    shareUrl = "https://laststream.app/#/detail/movie/42",
                    onCopyLink = {},
                    onSendToFriends = { list, _ -> sentCount = list.size },
                    onOpenWatchWith = {},
                    onDismiss = {},
                )
            }
        }
        onAllNodesWithText("Alice").onFirst().performClick()
        onAllNodesWithText("Envoyer (1)").onFirst().performClick()
        assertEquals(1, sentCount)

        setContent {
            LsTheme(LsDevice.Desktop) {
                DetailWatchWithDialog(
                    visible = true,
                    title = title,
                    friends = friends,
                    onStartParty = { startedCount = it.size },
                    onPlanEvening = { _, _ -> },
                    onDismiss = {},
                )
            }
        }
        onAllNodesWithText("Inviter").onFirst().performClick()
        onAllNodesWithText("Lancer avec Alice").onFirst().performClick()
        assertEquals(1, startedCount)
    }
}
