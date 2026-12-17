package app.laststream.ui.screens.auth

import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.ComposeUiTest
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.performSemanticsAction
import androidx.compose.ui.test.runDesktopComposeUiTest
import app.laststream.core.i18n.Strings
import app.laststream.core.repo.Settings
import app.laststream.ui.design.LsDevice
import app.laststream.ui.design.LsTheme
import app.laststream.ui.screens.settings.AppPreferences
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

private class InMemorySettings : Settings {
    private val map = linkedMapOf<String, String>()
    override fun get(key: String): String? = map[key]
    override fun set(key: String, value: String?) {
        if (value == null) map.remove(key) else map[key] = value
    }
}

@OptIn(ExperimentalTestApi::class)
class OnboardingFlowTest {

    private fun ComposeUiTest.settle(ms: Long = 1000) {
        repeat((ms / 100).toInt()) { mainClock.advanceTimeBy(100) }
    }

    private fun clickLabel(label: String) =
        SemanticsMatcher("clic « $label »") { it.config.getOrElseNullable(SemanticsActions.OnClick) { null }?.label == label }

    private fun ComposeUiTest.tap(text: String, index: Int = 0) {
        onAllNodes(clickLabel(text) or (hasText(text) and hasClickAction()))[index].performSemanticsAction(SemanticsActions.OnClick)
        settle()
    }

    private fun ComposeUiTest.seen(text: String) =
        assertTrue(onAllNodesWithText(text, substring = true, ignoreCase = true).fetchSemanticsNodes().isNotEmpty(), "absent : $text")

    @Test
    fun onboardingModelTransitionsAndPersistence() {
        val settings = InMemorySettings()
        assertTrue(OnboardingModel.shouldShow(settings))
        var st = OnboardingModel.load(settings)
        assertEquals(OnboardingStep.WelcomeTheme, st.step)
        assertEquals(25, st.progressPercent)

        st = OnboardingModel.next(st)
        assertEquals(OnboardingStep.Languages, st.step)
        assertEquals(50, st.progressPercent)

        st = OnboardingModel.previous(st)
        assertEquals(OnboardingStep.WelcomeTheme, st.step)

        st = OnboardingModel.skipStep(st)
        assertEquals(OnboardingStep.Languages, st.step)
        assertTrue(OnboardingStep.WelcomeTheme in st.skippedSteps)

        st = OnboardingModel.goTo(st, OnboardingStep.Ready)
        assertEquals(100, st.progressPercent)
        st = OnboardingModel.next(st)
        assertTrue(st.completed)
        assertTrue(st.isFinished)

        OnboardingModel.save(settings, st)
        assertFalse(OnboardingModel.shouldShow(settings))

        val skipped = OnboardingModel.skipAll(OnboardingState())
        assertTrue(skipped.dismissed)
        assertTrue(skipped.isFinished)

        OnboardingModel.reset(settings)
        assertTrue(OnboardingModel.shouldShow(settings))

        assertEquals("Français (VF)", OnboardingModel.audioLangLabel("fr"))
        assertEquals("English", OnboardingModel.audioLangLabel("en", en = true))
        assertEquals("Original audio (VOST)", OnboardingModel.audioLangLabel("vo", en = true))
        assertEquals("ES", OnboardingModel.audioLangLabel("es"))
    }

    @Test
    fun onboardingFlowCompleteFourSteps() {
        val settings = InMemorySettings()
        val prefs = AppPreferences(settings)
        Strings.current = Strings.forLanguage("fr")
        var openedSources = false
        var finishedState: OnboardingState? = null

        runDesktopComposeUiTest(1280, 900) {
            mainClock.autoAdvance = false
            setContent {
                LsTheme(LsDevice.Desktop) {
                    OnboardingFlow(
                        settings = settings,
                        prefs = prefs,
                        onOpenSources = { openedSources = true },
                        onFinished = { finishedState = it },
                    )
                }
            }
            settle()
            // Étape 1 : Bienvenue & thème
            seen("Bienvenue sur Laststream !")
            tap("Salle")
            assertEquals("salle", prefs.paletteId)
            tap("Suivant")

            // Étape 2 : Langues préférées
            seen("Langues préférées")
            tap("Version originale (VOST)")
            assertEquals("vo", prefs.audioLang)
            tap("Activés")
            assertFalse(prefs.subtitlesOn)
            tap("Précédent")
            seen("Bienvenue sur Laststream !")
            tap("Suivant")
            tap("Suivant")

            // Étape 3 : Connexion source / débrideur
            seen("Connecte une source ou un débrideur")
            tap("Choisir", 0)
            tap("Configurer mes sources")
            assertTrue(openedSources)
            tap("Suivant")

            // Étape 4 : Prêt à regarder
            seen("Prêt à regarder !")
            seen("Salle")
            seen("Extension Stremio")
            tap("Commencer à regarder")

            assertTrue(finishedState?.completed == true)
            assertFalse(OnboardingModel.shouldShow(settings))
        }
    }

    @Test
    fun onboardingFlowCanSkipStepAndSkipGuide() {
        val settings = InMemorySettings()
        Strings.current = Strings.forLanguage("fr")
        var finishedState: OnboardingState? = null

        runDesktopComposeUiTest(1280, 900) {
            mainClock.autoAdvance = false
            setContent {
                LsTheme(LsDevice.Desktop) {
                    OnboardingFlow(settings = settings, onFinished = { finishedState = it })
                }
            }
            settle()
            tap("Passer")
            seen("Langues préférées")
            tap("Ignorer le guide")
            assertTrue(finishedState?.dismissed == true)
            assertFalse(OnboardingModel.shouldShow(settings))
        }
    }
}
