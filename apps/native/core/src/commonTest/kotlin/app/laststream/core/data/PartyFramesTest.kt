package app.laststream.core.data

import app.laststream.core.api.ServerFrameDto
import app.laststream.core.model.PartyEnd
import app.laststream.core.model.PartyEvent
import app.laststream.core.model.PartyNoticeKind
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull

/** Trames simples d'une watch party (sans charge utile complexe) → événements de domaine. */
class PartyFramesTest {

    @Test
    fun tramesDeLaSeance() {
        assertEquals(PartyEvent.Countdown(42L), ServerFrameDto("countdown", at = 42L).toEvent())
        assertEquals(PartyEvent.Wait(listOf("ana")), ServerFrameDto("wait", who = listOf("ana")).toEvent())
        assertEquals(PartyEvent.Wait(emptyList()), ServerFrameDto("wait").toEvent())
        assertEquals(PartyEvent.Error("room_full"), ServerFrameDto("error", code = "room_full").toEvent())
        assertNull(ServerFrameDto("error").toEvent())
        assertEquals(PartyEvent.Ended(PartyEnd.Kicked), ServerFrameDto("ended", reason = "kicked").toEvent())
        assertEquals(PartyEvent.Ended(PartyEnd.Ended), ServerFrameDto("ended", reason = "inconnu").toEvent())
        assertNull(ServerFrameDto("state").toEvent())
        assertNull(ServerFrameDto("media").toEvent())
        assertNull(ServerFrameDto("settings").toEvent())
    }

    @Test
    fun tramesDesParticipants() {
        assertEquals(PartyEvent.Leave("u1"), ServerFrameDto("leave", user = "u1").toEvent())
        assertNull(ServerFrameDto("leave").toEvent())
        assertEquals(PartyEvent.Muted("u1", true), ServerFrameDto("muted", user = "u1", muted = true).toEvent())
        assertEquals(PartyEvent.Muted("u1", false), ServerFrameDto("muted", user = "u1").toEvent())
        assertEquals(PartyEvent.Host("u2"), ServerFrameDto("host", user = "u2").toEvent())
        assertEquals(PartyEvent.Removed("m1"), ServerFrameDto("removed", messageId = "m1").toEvent())
        val notice = ServerFrameDto("event", kind = "seek", by = "u1", pos = 12.5, delta = 30.0).toEvent() as PartyEvent.Notice
        assertEquals(PartyNoticeKind.Seek, notice.notice.kind)
        assertEquals(12.5, notice.notice.pos)
        assertNull(ServerFrameDto("event", kind = "inconnu").toEvent())
        assertNull(ServerFrameDto("join").toEvent())
        assertNull(ServerFrameDto("chat").toEvent())
        assertNull(ServerFrameDto("pong").toEvent())
    }
}
