package app.laststream.ui.screens.social.party

import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.test.ComposeUiTest
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.test.performTextClearance
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.runDesktopComposeUiTest
import app.laststream.core.demo.DemoGraph
import app.laststream.core.i18n.SocialStrings
import app.laststream.core.i18n.Strings
import app.laststream.ui.design.LsDevice
import app.laststream.ui.design.LsTheme
import app.laststream.ui.design.LsTvWidth
import app.laststream.ui.nav.LocalAppGraph
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNotNull
import kotlin.test.fail

/**
 * « Proposer une watch party » sur la démo : choix obligatoire d'un titre, recherche (moins de deux lettres, sans
 * résultat, résultats), série avec saison et épisode, visibilité publique, amis invités, puis création du salon.
 */
@OptIn(ExperimentalTestApi::class)
class CreatePartyDialogTest {
    private fun ComposeUiTest.settle(ms: Long = 400) {
        repeat((ms / 50).toInt()) { mainClock.advanceTimeBy(50) }
        waitForIdle()
    }

    private fun ComposeUiTest.has(text: String) = onAllNodes(hasText(text, substring = true, ignoreCase = true)).fetchSemanticsNodes().isNotEmpty()

    private fun ComposeUiTest.expect(text: String) {
        repeat(30) {
            if (has(text)) return
            settle(100)
        }
        fail("« $text » absent")
    }

    /** Bouton dont le libellé d'action (onClickLabel de LsButton) vaut [label]. */
    private fun clickLabel(label: String) = SemanticsMatcher("action « $label »") { it.config.getOrNull(SemanticsActions.OnClick)?.label == label }

    /** Attend qu'un nœud réponde à [m] (recherche après 300 ms d'attente), puis clique dessus. */
    private fun ComposeUiTest.clickWhen(m: SemanticsMatcher) {
        repeat(30) {
            if (onAllNodes(m).fetchSemanticsNodes().isNotEmpty()) {
                onAllNodes(m)[0].performClick()
                settle()
                return
            }
            settle(100)
        }
        fail("$m absent ; affiché : ${shown()}")
    }

    private fun ComposeUiTest.shown() =
        onAllNodes(hasText("", substring = true)).fetchSemanticsNodes().flatMap { n -> n.config.getOrNull(SemanticsProperties.Text)?.map { it.text }.orEmpty() }

    private fun ComposeUiTest.press(label: String) {
        expect(label)
        val nodes = onAllNodes(hasClickAction() and hasText(label, substring = true, ignoreCase = true))
        nodes[nodes.fetchSemanticsNodes().lastIndex].performClick()
        settle()
    }

    @Test
    fun proposerUneWatchParty() {
        Strings.current = Strings.forLanguage("fr")
        val s = SocialStrings.current
        var created: String? = null
        var dismissed = 0
        val graph = DemoGraph(simulate = false)
        runDesktopComposeUiTest(1280, 1000) {
            mainClock.autoAdvance = false
            setContent {
                LsTheme(LsDevice.Desktop, tvWidth = LsTvWidth.SMALL) {
                    CompositionLocalProvider(LocalAppGraph provides graph) {
                        CreatePartyDialog(true, { dismissed++ }, { created = it })
                    }
                }
            }
            settle(600)
            expect(s.proposeParty)
            press(s.openWaitingRoom)
            expect(s.chooseFirst)
            val field = onAllNodes(hasSetTextAction())[0]
            field.performTextInput("zzz")
            settle(800)
            expect(s.noResult)
            field.performTextClearance()
            field.performTextInput("Spring")
            settle(800)
            clickWhen(hasText("Spring Tales") and !hasSetTextAction())
            expect(s.change)
            onAllNodes(clickLabel("${s.seasonLabel} +1"))[0].performClick()
            onAllNodes(clickLabel("${s.episodeLabel} +1"))[0].performClick()
            onAllNodes(clickLabel("${s.episodeLabel} −1"))[0].performClick()
            settle()
            press(s.publicLabel)
            expect(s.listedInParties)
            press(s.privateLabel)
            press("Camille")
            press(s.change)
            onAllNodes(hasSetTextAction())[0].performTextInput("Sintel")
            settle(800)
            clickWhen(hasText("Sintel") and !hasSetTextAction())  // pas le champ de recherche, qui contient aussi « Sintel »
            press(s.openWaitingRoom)
            settle(600)
            assertNotNull(created, "salon créé ; affiché : ${shown()}")
            press(s.cancel)
            assertEquals(1, dismissed)
        }
    }
}
