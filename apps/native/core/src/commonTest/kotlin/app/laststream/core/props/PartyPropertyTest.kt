package app.laststream.core.props

import app.laststream.core.model.*
import io.kotest.property.Arb
import io.kotest.property.arbitrary.arbitrary
import io.kotest.property.arbitrary.boolean
import io.kotest.property.arbitrary.choice
import io.kotest.property.arbitrary.element
import io.kotest.property.arbitrary.int
import io.kotest.property.arbitrary.list
import io.kotest.property.arbitrary.long
import io.kotest.property.arbitrary.numericDouble
import io.kotest.property.arbitrary.string
import io.kotest.property.checkAll
import kotlinx.coroutines.test.runTest
import kotlin.math.abs
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertIs
import kotlin.test.assertTrue

/** Concept 9 — propriétés de la watch party (PartyRules.kt) : synchronisation, horloge, réducteur des événements. */
class PartyPropertyTest {
    private val names = Arb.element(listOf("Ana", "Bob", "Cyd", "Dan", "Eve"))
    private val participant = arbitrary { PartyParticipant(names.bind(), "#000000", host = Arb.boolean().bind()) }
    private val playback = arbitrary {
        PartyPlayback(Arb.boolean().bind(), Arb.numericDouble(0.0, 10_000.0).bind(), Arb.long(0L..1_000_000L).bind(), Arb.long(0L..100L).bind())
    }
    private val event: Arb<PartyEvent> = Arb.choice(
        arbitrary { PartyEvent.Join(participant.bind()) },
        arbitrary { PartyEvent.Leave(names.bind()) },
        arbitrary { PartyEvent.Host(names.bind()) },
        arbitrary { PartyEvent.Chat(PartyChatLine("c${Arb.int(0..400).bind()}", names.bind(), "x", 0)) },
        arbitrary { PartyEvent.Removed("c${Arb.int(0..400).bind()}") },
        arbitrary { PartyEvent.React(PartyReaction(names.bind(), "🍿", 0)) },
        arbitrary { PartyEvent.State(playback.bind(), names.bind()) },
        arbitrary { PartyEvent.Prep(names.bind(), Arb.boolean().bind(), null, Arb.element(PrepStatus.entries).bind()) },
        arbitrary { PartyEvent.Muted(names.bind(), Arb.boolean().bind()) },
        arbitrary { PartyEvent.Countdown(Arb.long(0L..10L).bind()) },
        arbitrary { PartyEvent.Link(Arb.element(PartyLink.entries).bind()) },
    )

    @Test
    fun laPositionAttendueAvanceSeulementQuandCaJoue() = runTest {
        checkAll(PROPS, playback, Arb.long(0L..2_000_000L)) { p, now ->
            val e = expectedPosition(p, now)
            assertTrue(e >= 0.0)
            if (!p.playing) assertEquals(p.pos, e)
            else assertEquals(maxOf(0.0, p.pos + maxOf(0L, now - p.at) / 1000.0), e, 1e-9)
            assertTrue(expectedPosition(p, now + 1000) >= e)
        }
    }

    @Test
    fun leDecalageDHorlogeCompenseUnAllerRetourSymetrique() = runTest {
        checkAll(PROPS, Arb.long(0L..1_000_000_000L), Arb.long(0L..2000L), Arb.long(-100_000L..100_000L)) { t0, rtt, offset ->
            val t1 = t0 + rtt
            val server = (t0 + t1) / 2 + offset
            assertEquals(offset, estimateOffset(t0, t1, server))
            val est = ClockEstimate().add(t0, t1, server)
            assertEquals(offset, est.offsetMs)
            // Un échantillon plus lent ne remplace pas le meilleur tant qu'il est récent.
            val slower = est.add(t1, t1 + rtt + 50, server + 999)
            assertEquals(est.offsetMs, slower.offsetMs)
            assertEquals(2, slower.samples)
        }
    }

    @Test
    fun laCorrectionDeDeriveSuitLesSeuilsDuProtocole() = runTest {
        checkAll(PROPS, Arb.numericDouble(0.0, 5000.0), Arb.numericDouble(-5.0, 5.0), Arb.boolean(), Arb.boolean()) { expected, gap, playing, canRate ->
            val a = driftAction(expected + gap, expected, playing, canRate)
            when {
                abs(gap) < DRIFT_IGNORE_SEC -> assertEquals(DriftAction.None, a)
                !playing || abs(gap) >= DRIFT_SEEK_SEC -> assertEquals(DriftAction.Seek(expected), a)
                !canRate -> assertEquals(if (abs(gap) >= 1.0) DriftAction.Seek(expected) else DriftAction.None, a)
                else -> assertEquals(if (gap > 0) RATE_SLOW else RATE_FAST, assertIs<DriftAction.Rate>(a).rate)
            }
        }
    }

    @Test
    fun leReducteurGardeUnEtatCoherent() = runTest {
        checkAll(PROPS, Arb.list(event, 0..60)) { events ->
            val s = events.fold(PartyState("room")) { acc, e -> reduceParty(acc, e) }
            assertTrue(s.chat.size <= PARTY_CHAT_MEMORY)
            assertTrue(s.reactions.size <= PARTY_REACTIONS_KEPT)
            assertEquals(s.participants.size, s.participants.map { it.name }.toSet().size)
            assertEquals(s.chat.size, s.chat.map { it.id }.toSet().size)
            val lastHost = events.filterIsInstance<PartyEvent.Host>().lastOrNull()
            if (lastHost != null && events.last() is PartyEvent.Host) assertTrue(s.participants.count { it.host } <= 1)
            assertEquals("room", s.roomId)
        }
    }

    @Test
    fun lesCommandesSontBornees() = runTest {
        checkAll(PROPS, Arb.int(-50..50), Arb.string(0..700), Arb.int(-3..30)) { n, text, attempt ->
            assertTrue(clampCountdown(n) in COUNTDOWN_MIN_SEC..COUNTDOWN_MAX_SEC)
            val c = cleanChat(text)
            if (c != null) assertTrue(c.length <= PARTY_CHAT_MAX_CHARS && c.isNotBlank())
            assertTrue(partyBackoff(attempt) in PARTY_BACKOFF_MS)
            assertTrue(partyBackoff(attempt) <= partyBackoff(attempt + 1))
        }
    }

    @Test
    fun lesCodesDeFermetureFinauxNeSeReconnectentPas() = runTest {
        checkAll(PROPS, Arb.int(3990..4020)) { code ->
            val end = partyEndOfClose(code)
            assertEquals(code in setOf(4000, 4001, 4003, 4004, 4009, 4010, 4011, 4012), end != null)
            val welcome = PartyEvent.Welcome("Ana", PartyRoom("r", "T", "Ana", PartyMedia(MediaType.Movie)), PartyPlayback(), listOf(PartyParticipant("Ana", "#000000", host = true)), emptyList())
            val s = reduceParty(PartyState("r"), welcome)
            assertTrue(s.amHost && s.canControl)
            if (end != null) assertEquals(PartyLink.Closed, reduceParty(s, PartyEvent.Ended(end)).link)
            assertEquals(partyEndOfRefusal("room_full"), PartyEnd.Full)
        }
    }
}
