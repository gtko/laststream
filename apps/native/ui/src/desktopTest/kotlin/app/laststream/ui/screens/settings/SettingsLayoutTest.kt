package app.laststream.ui.screens.settings

import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.graphics.toAwtImage
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.performSemanticsAction
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.ComposeUiTest
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.isRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performKeyInput
import androidx.compose.ui.test.pressKey
import androidx.compose.ui.test.requestFocus
import androidx.compose.ui.test.runDesktopComposeUiTest
import app.laststream.core.demo.DemoGraph
import app.laststream.core.i18n.Strings
import app.laststream.ui.design.InputMode
import app.laststream.ui.design.InputModeState
import app.laststream.ui.design.LsDevice
import app.laststream.ui.design.LsTheme
import app.laststream.ui.design.LsTvWidth
import app.laststream.ui.nav.LocalAppGraph
import app.laststream.ui.nav.LocalNavigator
import app.laststream.ui.screens.FakeNavigator
import kotlinx.coroutines.runBlocking
import java.io.File
import javax.imageio.ImageIO
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.IntRect
import androidx.compose.ui.unit.IntSize
import app.laststream.ui.design.Dpad

/**
 * Mise en page des lignes de réglages sur les trois appareils (et un bureau étroit) : aucun texte écrasé par le contrôle
 * à droite (la description « une lettre par ligne » de Réglages › Lecture), et la liste déroulante ancrée sous son
 * contrôle. Captures dans build/screens/reglages-*.png.
 */
@OptIn(ExperimentalTestApi::class)
class SettingsLayoutTest {
    private val out = File(System.getProperty("gallery.out") ?: "build/gallery").resolveSibling("screens").apply { mkdirs() }

    private enum class Dev(val w: Int, val h: Int, val device: LsDevice, val tag: String) {
        Tv(1280, 720, LsDevice.Tv, "tv"),
        Desktop(1440, 900, LsDevice.Desktop, "bureau"),
        Narrow(1000, 760, LsDevice.Desktop, "bureau-etroit"),
        Mobile(390, 844, LsDevice.Phone, "mobile"),

        /** Fenêtre haute : toute la page Lecture tient, la ligne du tampon a la place d'ouvrir sa liste dessous. */
        Tall(1440, 2400, LsDevice.Desktop, "bureau-haut"),
    }

    private fun demo(): DemoGraph = DemoGraph().also { g -> runBlocking { g.auth.signIn("", ""); g.auth.openProfile("p1") } }

    private fun ComposeUiTest.settle(ms: Long = 1200) = repeat((ms / 100).toInt()) { mainClock.advanceTimeBy(100) }

    private fun show(dev: Dev, section: SettingsSection, test: ComposeUiTest.(DemoGraph) -> Unit) {
        Strings.current = Strings.forLanguage("fr")
        val g = demo()
        runDesktopComposeUiTest(dev.w, dev.h) {
            mainClock.autoAdvance = false
            setContent {
                val input = if (dev == Dev.Tv) InputModeState(InputMode.Remote) else null
                LsTheme(dev.device, tvWidth = LsTvWidth.SMALL, inputMode = input) {
                    CompositionLocalProvider(LocalAppGraph provides g, LocalNavigator provides FakeNavigator()) { SettingsScreen(section) }
                }
            }
            settle()
            // Réglages fins repliés sous « Plus de réglages » : dépliés pour tout passer en revue.
            val more = onAllNodes(clickLabel("Plus de réglages"))
            repeat(more.fetchSemanticsNodes().size) { more[it].performSemanticsAction(SemanticsActions.OnClick) }
            settle(800)
            test(g)
        }
    }

    /** Textes de plus de 15 signes rendus sur moins de 140 dp et plus de 2 lignes : écrasés (une lettre ou un mot par ligne). */
    private fun ComposeUiTest.squashed(): List<String> {
        val texts = onAllNodes(SemanticsMatcher("texte") { it.config.getOrNull(SemanticsProperties.Text) != null }, useUnmergedTree = true).fetchSemanticsNodes()
        return texts.mapNotNull { n ->
            val t = n.config.getOrNull(SemanticsProperties.Text)?.joinToString("") { it.text }.orEmpty()
            val wDp = n.size.width / density.density
            val hDp = n.size.height / density.density
            if (t.length > 15 && wDp < 140f && hDp > 48f) "« $t » : ${wDp.toInt()}×${hDp.toInt()} dp" else null
        }
    }

    private fun clickLabel(label: String) = SemanticsMatcher("clic « $label »") {
        it.config.getOrElseNullable(SemanticsActions.OnClick) { null }?.label == label
    }

    private fun ComposeUiTest.capture(name: String) {
        // Liste ouverte : la fenêtre surgissante est une seconde racine ; la capture garde la page.
        val img = onAllNodes(isRoot())[0].captureToImage().toAwtImage()
        ImageIO.write(img, "png", File(out, "$name.png"))
    }

    /** La ligne du tampon est en bas de la page : hors de la fenêtre, ses bornes visibles sont vides. */
    private fun ComposeUiTest.bringBufferIntoView() {
        mainClock.autoAdvance = true
        onAllNodes(hasText("Standard"), useUnmergedTree = true)[0].performScrollTo()
        waitForIdle()
        mainClock.autoAdvance = false
    }

    private fun checkAll(dev: Dev) {
        for (section in SettingsSection.entries) {
            show(dev, section) { _ ->
                val bad = squashed()
                capture("reglages-${section.name.lowercase()}-${dev.tag}")
                assertTrue(bad.isEmpty(), "${dev.tag} › $section : textes écrasés ${bad.joinToString()}")
            }
        }
    }

    @Test fun toutesLesLignesBureau() = checkAll(Dev.Desktop)
    @Test fun toutesLesLignesBureauEtroit() = checkAll(Dev.Narrow)
    @Test fun toutesLesLignesMobile() = checkAll(Dev.Mobile)
    @Test fun toutesLesLignesTv() = checkAll(Dev.Tv)

    /** La description de « Taille de la mémoire tampon » garde la largeur de la colonne texte, le contrôle à sa droite. */
    @Test fun memoireTamponBureau() = show(Dev.Desktop, SettingsSection.Playback) { _ ->
        bringBufferIntoView()
        val desc = onAllNodes(hasText("Un tampon plus grand", substring = true), useUnmergedTree = true).fetchSemanticsNodes().single()
        val select = onAllNodes(hasText("Standard"), useUnmergedTree = true).fetchSemanticsNodes().first()
        assertTrue(desc.size.width / density.density > 250f, "description trop étroite : ${desc.size.width / density.density} dp")
        assertTrue(select.boundsInRoot.left > desc.boundsInRoot.right, "le contrôle est à droite du texte : ${select.boundsInRoot} / ${desc.boundsInRoot}")
    }

    /** Téléphone : le contrôle passe sous le libellé (web : `max-width: 760px`), le texte garde toute la largeur. */
    @Test fun memoireTamponMobileSousLeLibelle() = show(Dev.Mobile, SettingsSection.Playback) { _ ->
        bringBufferIntoView()
        val label = onAllNodes(hasText("Taille de la mémoire tampon"), useUnmergedTree = true).fetchSemanticsNodes().first()
        val select = onAllNodes(hasText("Standard"), useUnmergedTree = true).fetchSemanticsNodes().first()
        assertTrue(select.boundsInRoot.top > label.boundsInRoot.bottom, "le contrôle est sous le libellé : ${select.boundsInRoot} / ${label.boundsInRoot}")
    }

    /** Liste ouverte : ancrée 6 dp sous le contrôle, alignée à gauche ; un choix la ferme et applique la valeur. */
    @Test fun listeDeroulanteAncreeSousLeControle() = show(Dev.Tall, SettingsSection.Playback) { g ->
        val trigger = onAllNodes(hasText("Standard"), useUnmergedTree = true)[0]
        val anchor = trigger.fetchSemanticsNode().boundsInWindow
        trigger.performClick()
        settle(600)
        capture("reglages-liste-ouverte-bureau")
        val option = onAllNodes(hasText("Maximum"), useUnmergedTree = true).fetchSemanticsNodes().single()
        val top = option.boundsInWindow.top
        assertTrue(top >= anchor.bottom, "la liste s'ouvre sous le contrôle ($top < ${anchor.bottom})")
        assertTrue(top < anchor.bottom + 200f, "la liste reste collée au contrôle ($top)")
        // Alignée sur le bord gauche du contrôle, aussi large que lui (300 dp au moins), pas sur toute la fenêtre.
        assertTrue(option.boundsInWindow.left >= anchor.left, "la liste part du bord gauche du contrôle (${option.boundsInWindow.left} < ${anchor.left})")
        assertTrue(option.boundsInWindow.right <= anchor.left + maxOf(anchor.width, 300f * density.density) + 1f, "la liste a la largeur du contrôle (${option.boundsInWindow})")
        onAllNodes(hasText("Maximum"), useUnmergedTree = true)[0].performClick()
        settle(600)
        // « Maximum » est désormais la valeur du contrôle : « Grand » n'existe que dans la liste.
        assertEquals(0, onAllNodes(hasText("Grand"), useUnmergedTree = true).fetchSemanticsNodes().size, "la liste se ferme")
        assertEquals("max", AppPreferences.of(g.settings).options.bufferLevel.value)
    }

    /** Télécommande : la liste s'ouvre sur l'option choisie, ↓ puis OK choisit ; Retour referme sans changer. */
    @Test fun listeDeroulanteALaTelecommande() = show(Dev.Tv, SettingsSection.Playback) { g ->
        // Fermée : ← / → passent à la valeur voisine sans ouvrir (`.set-step`).
        onNode(clickLabel("Taille de la mémoire tampon")).requestFocus()
        settle(300)
        onNode(clickLabel("Taille de la mémoire tampon")).performKeyInput { pressKey(Key.DirectionRight) }
        settle(300)
        assertEquals("large", AppPreferences.of(g.settings).options.bufferLevel.value, "→ : valeur suivante")
        onNode(clickLabel("Taille de la mémoire tampon")).performKeyInput { pressKey(Key.DirectionLeft) }
        settle(300)
        assertEquals("standard", AppPreferences.of(g.settings).options.bufferLevel.value, "← : valeur précédente")
        onAllNodes(hasText("Standard"), useUnmergedTree = true)[0].performClick()
        settle(600)
        val popup = onAllNodes(hasText("Grand"), useUnmergedTree = true)[0]
        popup.performKeyInput { pressKey(Key.DirectionDown) }
        settle(300)
        popup.performKeyInput { pressKey(Key.Enter) }
        settle(600)
        assertEquals("large", AppPreferences.of(g.settings).options.bufferLevel.value, "↓ puis OK choisit « Grand »")
        assertEquals(0, onAllNodes(hasText("Maximum"), useUnmergedTree = true).fetchSemanticsNodes().size, "la liste se ferme")
        onAllNodes(hasText("Grand"), useUnmergedTree = true)[0].performClick()
        settle(600)
        onAllNodes(hasText("Maximum"), useUnmergedTree = true)[0].performKeyInput { pressKey(Key.Escape) }
        settle(600)
        assertEquals(0, onAllNodes(hasText("Maximum"), useUnmergedTree = true).fetchSemanticsNodes().size, "Retour ferme la liste")
        assertEquals("large", AppPreferences.of(g.settings).options.bufferLevel.value)
    }

    @Test fun ligneEnLigneOuSousLeLibelle() {
        assertTrue(settingRowInline(width = 680, controlMin = 220, gap = 24, textMin = 180))
        assertFalse(settingRowInline(width = 342, controlMin = 220, gap = 24, textMin = 180))
        assertTrue(settingRowInline(width = 342, controlMin = 48, gap = 24, textMin = 180), "un interrupteur reste à droite")
    }

    @Test fun listeSousLeControleSinonAuDessus() {
        val anchor = IntRect(100, 200, 400, 244)
        val win = IntSize(1440, 900)
        assertEquals(IntOffset(100, 250), selectPopupOffset(anchor, win, IntSize(300, 200), 6))
        val low = IntRect(100, 800, 400, 844)
        assertEquals(IntOffset(100, 594), selectPopupOffset(low, win, IntSize(300, 200), 6), "pas la place dessous : au-dessus")
        assertEquals(IntOffset(1140, 250), selectPopupOffset(IntRect(1300, 200, 1400, 244), win, IntSize(300, 200), 6), "jamais hors de la fenêtre")
        assertEquals(IntOffset(0, 0), selectPopupOffset(IntRect(0, 10, 100, 50), IntSize(400, 300), IntSize(300, 900), 6), "plus haute que la fenêtre")
    }

    @Test fun pasDansLaListe() {
        assertEquals(1, selectStep(0, 3, Dpad.Down))
        assertEquals(2, selectStep(2, 3, Dpad.Down))
        assertEquals(0, selectStep(0, 3, Dpad.Up))
        assertEquals(1, selectStep(1, 3, Dpad.Left))
        assertEquals(null, selectNeighbour(0, 3, Dpad.Left))
        assertEquals(1, selectNeighbour(0, 3, Dpad.Right))
        assertEquals(null, selectNeighbour(2, 3, Dpad.Right))
        assertEquals(1, selectNeighbour(2, 3, Dpad.Left))
        assertEquals(null, selectNeighbour(1, 3, Dpad.Up))
        assertEquals(null, selectNeighbour(-1, 3, Dpad.Right), "valeur inconnue : rien")
    }
}
