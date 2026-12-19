package app.laststream.ui.screens.player

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.runDesktopComposeUiTest
import app.laststream.core.i18n.Strings
import app.laststream.core.model.Friend
import app.laststream.core.model.FriendWatching
import app.laststream.core.model.Handle
import app.laststream.core.model.MediaType
import app.laststream.core.model.NoteTarget
import app.laststream.core.model.PresenceStatus
import app.laststream.core.model.TitleSummary
import app.laststream.ui.design.LsDevice
import app.laststream.ui.design.LsTheme
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue

/** Puce « Un ami regarde aussi » : amis retenus, texte, rendu et « Se caler sur elle ». */
@OptIn(ExperimentalTestApi::class)
class PlayerWatchChipTest {
    private val ep = TitleSummary("1399", MediaType.Series, "GoT")
    private fun friend(pid: String, w: FriendWatching?, status: PresenceStatus = PresenceStatus.Online) =
        Friend(pid, Handle("Ami$pid", "0001"), "#7C5CFF", status, watching = w)

    @Test
    fun amisSurLeMemeEpisode() {
        Strings.current = Strings.forLanguage("fr")
        val t = NoteTarget(MediaType.Series, "1399", 1, 2)
        val circle = listOf(
            friend("a", FriendWatching(ep, 1, 2, positionSec = 500.0)),
            friend("b", FriendWatching(ep, 1, 3, positionSec = 10.0)),
            friend("c", FriendWatching(ep, 1, 2, positionSec = 9_999.0, durationSec = 3_000.0)),
            friend("d", FriendWatching(ep, 1, 2, positionSec = 10.0), PresenceStatus.Offline),
            friend("e", FriendWatching(ep, 1, 2)),
            friend("f", null),
            friend("a", FriendWatching(ep, 1, 2, positionSec = 1.0)),
        )
        val peers = WatchChipLogic.peers(circle, t, 0.0)
        assertEquals(listOf("a" to 500.0, "c" to 3_000.0), peers.map { it.pid to it.pos })
        assertTrue(WatchChipLogic.peers(circle, null, 0.0).isEmpty())
        assertEquals(60.0, WatchChipLogic.peers(listOf(friend("x", FriendWatching(ep, 1, 2, positionSec = 90.0))), t, 60.0).single().pos)
        assertEquals("Léo regarde aussi ·", WatchChipLogic.text("Léo", 0))
        assertEquals("Léo et 1 autre regardent aussi ·", WatchChipLogic.text("Léo", 1))
        assertEquals("Léo et 2 autres regardent aussi ·", WatchChipLogic.text("Léo", 2))
        assertEquals("?", WatchChipLogic.initial(" "))
        assertEquals("L", WatchChipLogic.initial("léo"))
    }

    @Test
    fun puceSeCaleSurLAmi() {
        Strings.current = Strings.forLanguage("fr")
        var seek = -1.0
        runDesktopComposeUiTest(1280, 720) {
            setContent {
                LsTheme(LsDevice.Desktop) {
                    Box(Modifier.fillMaxSize()) { WatchChip(listOf(WatchPeer("a", "Camille", "#7C5CFF", 754.0), WatchPeer("b", "Léo", "#19C3A6", 3.0)), uiShown = true, belowIndicator = true) { seek = it.pos } }
                }
            }
            waitForIdle()
            onNodeWithText("Camille et 1 autre regardent aussi ·").assertExists()
            onNodeWithText("Se caler sur elle").performClick()
            assertEquals(754.0, seek)
        }
    }
}
