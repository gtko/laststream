package app.laststream.core.props

import app.laststream.core.i18n.SocialStrings
import app.laststream.core.i18n.Strings
import app.laststream.core.i18n.fill
import app.laststream.core.model.*
import io.kotest.property.Arb
import io.kotest.property.arbitrary.arbitrary
import io.kotest.property.arbitrary.boolean
import io.kotest.property.arbitrary.element
import io.kotest.property.arbitrary.int
import io.kotest.property.arbitrary.list
import io.kotest.property.arbitrary.long
import io.kotest.property.arbitrary.string
import io.kotest.property.checkAll
import kotlinx.coroutines.test.runTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue

/** Concept 9 — propriétés du cœur social (SocialRules.kt) : handles, ordre des amis, activité, codes de salon. */
class SocialPropertyTest {
    private val tagChar = Arb.element(TAG_ALPHABET.toList())
    private val nameChar = Arb.element(("abcdefghijklmnopqrstuvwxyzÉéèàçABCXYZ0123456789 _-").toList())

    private val friend = arbitrary {
        Friend(
            pid = "p${Arb.int(0..30).bind()}",
            handle = Handle("N${Arb.int(0..99).bind()}", "ABCD"),
            avatarColor = "#123456",
            status = Arb.element(PresenceStatus.entries).bind(),
            watching = if (Arb.boolean().bind()) FriendWatching(TitleSummary("1", MediaType.Movie, "T")) else null,
            favorite = Arb.boolean().bind(),
            muted = Arb.boolean().bind(),
        )
    }

    @Test
    fun unHandleValideSeRelitIdentique() = runTest {
        checkAll(PROPS, Arb.list(nameChar, 2..20), Arb.list(tagChar, 4..4)) { name, tag ->
            val n = name.joinToString("").trim().ifEmpty { "ab" }.let { if (it.length < 2) it + "x" else it }
            val h = validateHandle("$n#${tag.joinToString("").lowercase()}")
            assertNotNull(h)
            assertEquals(tag.joinToString(""), h.tag)
            assertEquals(h, validateHandle(h.full))
        }
    }

    @Test
    fun unHandleSansDieseOuAuTagInvalideEstRefuse() = runTest {
        checkAll(PROPS, Arb.string(0..30)) { s ->
            val h = validateHandle(s)
            if (!s.contains('#')) assertNull(h)
            if (h != null) {
                assertEquals(TAG_LENGTH, h.tag.length)
                assertTrue(h.tag.all { it in TAG_ALPHABET })
            }
        }
    }

    @Test
    fun lOrdreDesAmisMetCeuxQuiRegardentDevantEtOublieLesMasques() = runTest {
        checkAll(PROPS, Arb.list(friend, 0..12)) { list ->
            val snap = FriendsSnapshot(friends = list)
            val ordered = friendsOrder(snap)
            assertTrue(ordered.none { it.muted })
            assertEquals(snap.circle.count { !it.muted }, ordered.size)
            val firstNotWatching = ordered.indexOfFirst { !it.isWatching }
            if (firstNotWatching >= 0) assertTrue(ordered.drop(firstNotWatching).none { it.isWatching })
            val groups = railGroups(snap)
            assertEquals(snap.circle.size, groups.values.sumOf { it.size })
            val counts = friendCounts(ordered)
            assertTrue(counts.watching <= counts.online)
        }
    }

    @Test
    fun lActiviteGardeUnEvenementParAmiEtParTitre() = runTest {
        val entry = arbitrary {
            ActivityEntry(
                "a${Arb.int(0..1000).bind()}", "p${Arb.int(0..4).bind()}", "N", "#000000", Arb.element(ActivityKind.entries).bind(),
                TitleSummary(Arb.int(0..5).bind().toString(), MediaType.Movie, "T"), Arb.long(0L..1_000_000L).bind(),
            )
        }
        checkAll(PROPS, Arb.list(entry, 0..40)) { items ->
            val out = activityItems(items, muted = setOf("p0"))
            assertTrue(out.size <= ACTIVITY_ROW_MAX)
            assertTrue(out.none { it.pid == "p0" })
            assertEquals(out.size, out.map { it.pid + it.title.id }.toSet().size)
            assertEquals(out.sortedByDescending { it.at }, out)
        }
    }

    @Test
    fun leCodeDUnSalonSeRetrouveDansSesLiens() = runTest {
        val idChar = Arb.element(("ABCabcxyz019_-").toList())
        checkAll(PROPS, Arb.list(idChar, 16..32)) { chars ->
            val id = chars.joinToString("")
            assertEquals(id, roomIdOfCode(id))
            assertEquals(id, roomIdOfCode("  ${partyLinkOf("https://app.laststream.app/", id)} "))
            assertEquals(id, roomIdOfCode(guestLinkOf("https://app.laststream.app", id, "jeton+secret/=")))
            assertNull(roomIdOfCode("https://exemple.test/autre#/films"))
        }
    }

    @Test
    fun percentEncodeNeGardeQueDesCaracteresSurs() = runTest {
        checkAll(PROPS, Arb.string(0..24)) { s ->
            val e = percentEncode(s)
            assertTrue(e.all { it.isLetterOrDigit() && it.code < 128 || it in "-_.!~*'()%" })
        }
    }

    @Test
    fun conversationsDirectes() = runTest {
        checkAll(PROPS, Arb.string(1..12)) { pid ->
            assertEquals(pid, peerOfConv(dmConv(pid)))
            assertNull(peerOfConv("g:$pid"))
            assertEquals(pid.trim().takeIf { it.isNotEmpty() }, cleanMessage(pid))
        }
    }

    @Test
    fun lesSoireesSontRangeesDansUnSeulOngletParDate() = runTest {
        val now = 10 * 24 * 3_600_000L
        val dayStart = now - 3_600_000L
        val dayEnd = dayStart + 24 * 3_600_000L
        val evening = arbitrary {
            Evening("e${Arb.int(0..999).bind()}", "S", Arb.long(0L..20 * 24 * 3_600_000L).bind(), "Europe/Paris", "h", "H", "#000000", false, cancelled = false)
        }
        checkAll(PROPS, Arb.list(evening, 0..15)) { all ->
            val tonight = eveningsFor(EveningTab.Tonight, all, now, dayStart, dayEnd)
            val upcoming = eveningsFor(EveningTab.Upcoming, all, now, dayStart, dayEnd)
            val past = eveningsFor(EveningTab.Past, all, now, dayStart, dayEnd)
            assertTrue(tonight.none { it in upcoming })
            assertTrue(upcoming.none { it in past })
            assertEquals(upcoming.sortedBy { it.startsAt }, upcoming)
            assertTrue(all.all { it.going == 0 })
        }
    }

    @Test
    fun unSalonPleinNaPlusDePlace() = runTest {
        checkAll(PROPS, Arb.int(0..30), Arb.int(2..20)) { n, max ->
            val room = PartyRoom("r", "T", "h", PartyMedia(MediaType.Movie), participants = n, maxParticipants = max)
            assertEquals(n < max, room.hasRoom)
        }
    }

    @Test
    fun fillRemplaceChaqueCleEtLaisseLeReste() = runTest {
        checkAll(PROPS, Arb.string(0..20), Arb.int(0..999)) { prefix, n ->
            val clean = prefix.replace("{", "").replace("}", "")
            assertEquals(clean + n + "{autre}", fill(clean + "{n}{autre}", "n" to n))
        }
    }

    @Test
    fun socialStringsSuitLaLangue() = runTest {
        checkAll(PROPS, Arb.string(0..6)) { code ->
            val en = code.lowercase().startsWith("en")
            assertEquals(if (en) "Together" else "Ensemble", SocialStrings.forCode(code).ensemble)
        }
        assertEquals("Ensemble", SocialStrings.forCode(null).ensemble)
    }

    @Test
    fun lesDeuxCataloguesChoisissentLaMemeLangue() = runTest {
        checkAll(PROPS, Arb.string(0..6), Arb.string(0..6)) { profile, system ->
            val ui = Strings.resolve(profile, system)
            assertEquals(ui.code == "en", SocialStrings.forCode(ui.code).isEnglish)
            assertEquals(Strings.forLanguage(ui.code), ui)
        }
    }
}
