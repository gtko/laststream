package app.laststream.ui.screens.social

import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.test.ComposeUiTest
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performKeyInput
import androidx.compose.ui.test.pressKey
import androidx.compose.ui.test.runDesktopComposeUiTest
import app.laststream.core.i18n.Strings
import app.laststream.core.model.PresenceStatus
import app.laststream.ui.design.LsDevice
import app.laststream.ui.design.LsTheme
import app.laststream.ui.nav.LocalAppGraph
import app.laststream.ui.nav.LocalNavigator
import app.laststream.ui.nav.Route
import app.laststream.ui.screens.FakeNavigator
import app.laststream.ui.screens.ScreenGraph
import androidx.compose.ui.unit.dp
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertIs
import kotlin.test.assertTrue

/** Tests unitaires et Compose UI des avatars d'amis et de la navigation Retour dans les écrans sociaux. */
@OptIn(ExperimentalTestApi::class)
class SocialAvatarsAndBackTest {
    private fun ComposeUiTest.settle(ms: Long = 500) {
        repeat((ms / 50).toInt()) {
            mainClock.advanceTimeBy(50)
            Thread.sleep(5)
        }
    }

    private fun scene(nav: FakeNavigator, content: @Composable () -> Unit, steps: ComposeUiTest.() -> Unit) {
        Strings.current = Strings.forLanguage("fr")
        runDesktopComposeUiTest(1280, 800) {
            mainClock.autoAdvance = false
            setContent {
                LsTheme(LsDevice.Desktop) {
                    CompositionLocalProvider(LocalAppGraph provides ScreenGraph(null), LocalNavigator provides nav) {
                        content()
                    }
                }
            }
            settle(800)
            steps()
        }
    }

    @Test
    fun avatarInitialEtVisualResolusProprement() {
        assertEquals("C", avatarInitial("camille"))
        assertEquals("?", avatarInitial("   "))
        val img = assertIs<AvatarVisual.Image>(avatarVisual("Camille", "https://cdn.example/a.webp"))
        assertEquals("https://cdn.example/a.webp", img.url)
        val http = assertIs<AvatarVisual.Image>(avatarVisual("Camille", "http://cdn.example/a.png"))
        assertEquals("http://cdn.example/a.png", http.url)
        val glyph = assertIs<AvatarVisual.Glyph>(avatarVisual("Camille", "🦊"))
        assertEquals("🦊", glyph.text)
        val colFallback = assertIs<AvatarVisual.Initial>(avatarVisual("Camille", "col:anime:fox"))
        assertEquals("C", colFallback.letter)
        val blankFallback = assertIs<AvatarVisual.Initial>(avatarVisual("Inès", " "))
        assertEquals("I", blankFallback.letter)
    }

    @Test
    fun friendAvatarRenduImageGlypheEtInitiale() {
        scene(FakeNavigator(), {
            androidx.compose.foundation.layout.Row {
                FriendAvatar("Camille", "#7C5CFF", 48.dp, status = PresenceStatus.Online, live = true, avatar = "🦊")
                FriendAvatar("Inès", "#FFB020", 48.dp, status = PresenceStatus.Away, avatar = null)
                FriendAvatar("Hugo", "#19C3A6", 48.dp, avatar = "https://example.invalid/avatar.webp")
            }
        }) {
            assertTrue(onAllNodes(hasText("🦊")).fetchSemanticsNodes().isNotEmpty())
            assertTrue(onAllNodes(hasText("I")).fetchSemanticsNodes().isNotEmpty())
        }
    }

    @Test
    fun retourUiEtEscapeDansFriendsScreen() {
        val nav = FakeNavigator(Route.Friends)
        scene(nav, { FriendsScreen() }) {
            assertTrue(onAllNodes(hasText("🦊")).fetchSemanticsNodes().isNotEmpty())
            onAllNodes(hasContentDescription("Retour"))[0].performClick()
            settle(200)
            assertEquals(1, nav.history.size)
            onRoot().performKeyInput { pressKey(Key.Escape) }
            settle(200)
            assertEquals(2, nav.history.size)
        }
    }

    @Test
    fun retourUiEtEscapeDansFriendProfileScreen() {
        val nav = FakeNavigator(Route.FriendProfile("f1"))
        scene(nav, { FriendProfileScreen("f1") }) {
            assertTrue(onAllNodes(hasText("🦊")).fetchSemanticsNodes().isNotEmpty())
            onAllNodes(hasContentDescription("Retour"))[0].performClick()
            settle(200)
            assertEquals(1, nav.history.size)
            onRoot().performKeyInput { pressKey(Key.Escape) }
            settle(200)
            assertEquals(2, nav.history.size)
        }
    }

    @Test
    fun retourUiEtEscapeDansConversationScreen() {
        val nav = FakeNavigator(Route.Conversation("dm:f1", "Camille"))
        scene(nav, { ConversationScreen("dm:f1", "Camille") }) {
            assertTrue(onAllNodes(hasText("🦊")).fetchSemanticsNodes().isNotEmpty())
            onAllNodes(hasContentDescription("Retour"))[0].performClick()
            settle(200)
            assertEquals(1, nav.history.size)
            onRoot().performKeyInput { pressKey(Key.Escape) }
            settle(200)
            assertEquals(2, nav.history.size)
        }
    }

    @Test
    fun retourUiEtEscapeDansEnsembleScreen() {
        val nav = FakeNavigator(Route.Ensemble)
        scene(nav, { EnsembleScreen() }) {
            assertTrue(onAllNodes(hasText("🦊")).fetchSemanticsNodes().isNotEmpty())
            onAllNodes(hasText("Rejoindre avec un code"))[0].performClick()
            settle(200)
            onRoot().performKeyInput { pressKey(Key.Escape) }
            settle(200)
            assertEquals(0, nav.history.size)
            onRoot().performKeyInput { pressKey(Key.Escape) }
            settle(200)
            assertEquals(1, nav.history.size)
            onAllNodes(hasContentDescription("Retour"))[0].performClick()
            settle(200)
            assertEquals(2, nav.history.size)
        }
    }
}
