package app.laststream.ui.screens.social

import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.graphics.toAwtImage
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.ComposeUiTest
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.onLast
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.test.performTextReplacement
import androidx.compose.ui.test.runDesktopComposeUiTest
import app.laststream.core.demo.DEMO_ROOM_ID
import app.laststream.core.i18n.Strings
import app.laststream.player.PlayerState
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
import app.laststream.ui.screens.ScreenGraph
import app.laststream.ui.screens.player.LocalPlayerEngineFactory
import app.laststream.ui.screens.player.LocalWindowControls
import app.laststream.ui.screens.player.WindowControls
import app.laststream.ui.screens.social.party.PartyScreen
import java.io.File
import javax.imageio.ImageIO
import kotlin.test.Test
import kotlin.test.assertTrue
import kotlin.test.fail

/**
 * Écrans sociaux rendus avec les données de la démo (amis, soirées, salons) en TV, bureau et téléphone : contenu affiché,
 * gestes principaux (onglets, code de salon, ajout d'ami, message, salle d'attente, lecture synchronisée). Captures dans
 * apps/native/ui/build/screens/.
 */
@OptIn(ExperimentalTestApi::class)
class SocialScreensTest {
    private val out = File(System.getProperty("gallery.out") ?: "build/gallery").resolveSibling("screens").apply { mkdirs() }

    private enum class Dev(val w: Int, val h: Int, val device: LsDevice, val tag: String) {
        Tv(1280, 720, LsDevice.Tv, "tv-1280x720"),
        Desktop(1440, 900, LsDevice.Desktop, "bureau-1440x900"),
        Mobile(390, 844, LsDevice.Phone, "mobile-390x844"),
        /** Bureau très haut : toutes les rangées sont composées, jusqu'au bas de la page. */
        Tall(1440, 5200, LsDevice.Desktop, "bureau-1440x5200"),
    }

    private fun scene(
        dev: Dev,
        nav: FakeNavigator = FakeNavigator(),
        engine: FakePlayerEngine = FakePlayerEngine(),
        content: @Composable () -> Unit,
        steps: ComposeUiTest.() -> Unit,
    ) {
        Strings.current = Strings.forLanguage("fr")
        runDesktopComposeUiTest(dev.w, dev.h) {
            mainClock.autoAdvance = false
            setContent {
                val input = if (dev == Dev.Tv) InputModeState(InputMode.Remote) else null
                LsTheme(dev.device, tvWidth = LsTvWidth.SMALL, inputMode = input) {
                    CompositionLocalProvider(
                        LocalAppGraph provides ScreenGraph(null),
                        LocalNavigator provides nav,
                        LocalPlayerEngineFactory provides { engine },
                        LocalWindowControls provides object : WindowControls {
                            override val isFullscreen = false
                            override fun toggleFullscreen() {}
                        },
                    ) { content() }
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

    private fun ComposeUiTest.tap(text: String, exact: Boolean = false, last: Boolean = false) {
        expect(text)
        val nodes = onAllNodes(hasText(text, substring = !exact))
        (if (last) nodes.onLast() else nodes[0]).performClick()
        settle()
    }

    private fun ComposeUiTest.type(text: String, field: Int = 0) {
        onAllNodes(hasSetTextAction())[field].performTextInput(text)
        settle(200)
    }

    private fun ComposeUiTest.shot(name: String, dev: Dev) {
        val file = File(out, "social-$name-${dev.tag}.png")
        ImageIO.write(onRoot().captureToImage().toAwtImage(), "png", file)
        assertTrue(file.length() > 0)
    }

    @Test
    fun ensembleMaintenantEtSoirees() = scene(Dev.Tv, content = { EnsembleScreen() }) {
        expect("Tes amis")
        expect("Salons et soirées")
        expect("Camille")
        shot("ensemble", Dev.Tv)
        tap("Ce soir")
        tap("À venir")
        tap("Passées")
        tap("Salons publics")
        tap("Actualiser la liste")
        expect("Hôte")
    }

    @Test
    fun ensembleCodeEtFeuilles() {
        val nav = FakeNavigator()
        scene(Dev.Desktop, nav, content = { EnsembleScreen() }) {
            tap("Rejoindre avec un code")
            type("n'importe quoi")
            tap("Rejoindre", exact = true)
            expect("Code non reconnu")
            onAllNodes(hasSetTextAction())[0].performTextReplacement("https://app.laststream.app/#/party/$DEMO_ROOM_ID")
            tap("Rejoindre", exact = true)
            assertTrue(Route.Party(DEMO_ROOM_ID) in nav.history)
            tap("Planifier une soirée")
            expect("Répéter")
            tap("Planifier", exact = true, last = true)
            expect("Ex. Soirée Dune 2")
            type("Soirée test", 1)
            tap("Demain", exact = true)
            tap("Chaque semaine")
            tap("Camille", exact = true, last = true)
            tap("+", exact = true, last = true)
            tap("Planifier", exact = true, last = true)
            settle(600)
            assertTrue(!has("Répéter"))
            tap("Créer un salon")
            expect("Qui peut rejoindre")
            tap("Public", exact = true, last = true)
            tap("Ouvrir le salon d’attente")
            expect("Choisis d’abord")
        }
    }

    @Test
    fun ensembleComplet() = scene(Dev.Tall, content = { EnsembleScreen() }) {
        // Activité des amis (affiche, ami, badge), tuiles « Créer un salon » et « Proposer une soirée ».
        expect("Camille")
        settle(600)
        shot("ensemble-complet", Dev.Tall)
    }

    @Test
    fun ficheDUnAmiComplete() = scene(Dev.Tall, content = { FriendProfileScreen("f1") }) {
        expect("Camille")
        settle(600)
        shot("ami-complet", Dev.Tall)
    }

    @Test
    fun ensembleTelephone() = scene(Dev.Mobile, content = { EnsembleScreen() }) {
        expect("Ensemble")
        shot("ensemble", Dev.Mobile)
        tap("Ce soir")
        shot("ensemble-ce-soir", Dev.Mobile)
    }

    @Test
    fun amisDemandesEtDiscussions() = scene(Dev.Desktop, content = { FriendsScreen() }) {
        expect("D3M0")
        expect("Demandes")
        shot("amis", Dev.Desktop)
        tap("Absent", exact = true)
        type("pas un handle")
        tap("Ajouter", exact = true)
        expect("Pseudo invalide")
        onAllNodes(hasSetTextAction())[0].performTextReplacement("Nora#AB23")
        tap("Ajouter", exact = true)
        expect("Demande envoyée")
        onAllNodes(hasSetTextAction())[0].performTextReplacement("cam")
        settle()
        onAllNodes(hasSetTextAction())[0].performTextReplacement("")
        tap("Accepter")
        tap("Discussions")
        expect("Camille")
        shot("discussions", Dev.Desktop)
    }

    @Test
    fun statutPersonnalise() = scene(Dev.Desktop, content = { FriendsScreen() }) {
        tap("Statut personnalisé…")
        expect("Effacer automatiquement")
        type("Soirée SF")
        tap("🍿", exact = true, last = true)
        tap("ce soir", exact = true)
        tap("Enregistrer", exact = true)
        expect("🍿 Soirée SF")
        tap("Statut personnalisé…")
        tap("Effacer le statut")
        settle(400)
        assertTrue(!has("🍿 Soirée SF"))
    }

    @Test
    fun ficheDUnAmi() = scene(Dev.Tv, content = { FriendProfileScreen("f1") }) {
        expect("Camille")
        expect("Message")
        shot("fiche-ami", Dev.Tv)
        tap("Retirer des amis")
        expect("de tes amis ?")
        tap("Annuler", exact = true, last = true)
        tap("Inviter dans ma watch party")
        expect("Proposer une watch party")
    }

    @Test
    fun discussion() = scene(Dev.Mobile, content = { ConversationScreen("dm:f1", "Camille") }) {
        expect("Discussion avec Camille")
        type("Ce soir 21 h ?")
        tap("Envoyer")
        expect("Ce soir 21 h ?")
        shot("discussion", Dev.Mobile)
    }

    @Test
    fun salleDAttenteEtLecture() {
        val engine = FakePlayerEngine(PlayerState(tracks = FakePlayerEngine.TRACKS))
        scene(Dev.Desktop, engine = engine, content = { PartyScreen(DEMO_ROOM_ID) }) {
            expect("Participants")
            expect("Participants")
            shot("salon", Dev.Desktop)
            tap("Prêt !")
            type("On lance ?")
            tap("Envoyer")
            expect("On lance ?")
            onAllNodes(hasText("🔥"))[0].performClick()
            tap("Inviter", exact = true)
            expect("Scanne avec ton téléphone")
            settle(400)
            tap("Rejoindre la lecture")
            settle(2500)
            engine.setPaused(true)
            settle(800)
            shot("salon-lecture", Dev.Desktop)
        }
    }

    @Test
    fun salonIntrouvable() {
        val nav = FakeNavigator(Route.Party("inconnu"))
        scene(Dev.Tv, nav, content = { PartyScreen("salonInconnu00000") }) {
            expect("Retour")
            tap("Retour")
            assertTrue(nav.history.isNotEmpty())
        }
    }
}
