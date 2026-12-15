package app.laststream.core.props

import app.laststream.core.model.EpgProgram
import app.laststream.core.model.TvChannel
import app.laststream.core.model.TvFavorites
import app.laststream.core.model.TvStream
import io.kotest.property.Arb
import io.kotest.property.arbitrary.arbitrary
import io.kotest.property.arbitrary.int
import io.kotest.property.arbitrary.list
import io.kotest.property.arbitrary.long
import io.kotest.property.arbitrary.map
import io.kotest.property.arbitrary.string
import io.kotest.property.checkAll
import kotlinx.coroutines.test.runTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

/** Concept 9 — propriétés des chaînes favorites (TvFavorites). */
class TvFavoritesPropertyTest {
    private val channel = arbitrary {
        val n = Arb.int(0..30).bind()
        TvChannel(id = "c$n", name = "Chaîne $n", num = if (n < 10) n + 1 else null, streams = listOf(TvStream("https://cdn.test/$n.m3u8")))
    }
    private val channels = Arb.list(channel, 0..20).map { l -> l.distinctBy { it.id } }

    @Test
    fun toggleDeuxFoisRendLaListe() = runTest {
        checkAll(PROPS, channels, channel) { list, ch ->
            val (once, on) = TvFavorites.toggle(list, ch)
            assertEquals(list.none { it.id == ch.id }, on)
            assertEquals(on, once.any { it.id == ch.id })
            val (twice, back) = TvFavorites.toggle(once, ch)
            assertFalse(back == on)
            if (on) assertEquals(list, twice)
        }
    }

    @Test
    fun encodeDecodeAllerRetour() = runTest {
        checkAll(PROPS, channels, Arb.string(0..20)) { list, junk ->
            assertEquals(list, TvFavorites.decode(TvFavorites.encode(list)))
            assertTrue(TvFavorites.decode("{$junk").isEmpty())
            assertTrue(TvFavorites.decode(null).isEmpty())
        }
    }

    @Test
    fun favorisDAbordSansPerte() = runTest {
        checkAll(PROPS, channels, channels) { all, favs ->
            val sorted = TvFavorites.favoritesFirst(all, favs)
            assertEquals(all.toSet(), sorted.toSet())
            val ids = favs.map { it.id }.toSet()
            val firstOff = sorted.indexOfFirst { it.id !in ids }.let { if (it < 0) sorted.size else it }
            assertTrue(sorted.drop(firstOff).none { it.id in ids })
            val row = TvFavorites.rowChannels(favs, all)
            assertEquals(favs.asReversed().take(TvFavorites.FETCH_MAX).map { it.id }, row.map { it.id })
        }
    }

    @Test
    fun cartesBorneesEtPertinentes() = runTest {
        checkAll(PROPS, channels, Arb.long(0L, 100_000L), Arb.list(Arb.long(-20_000L, 20_000L), 0..6)) { chs, now, offsets ->
            val programs = chs.associate { ch -> ch.epgId to offsets.map { o -> EpgProgram(ch.epgId, now + o, now + o + 1800, "P$o") } }
            val cards = TvFavorites.airings(chs, programs, now, max = 5)
            assertTrue(cards.size <= 5)
            cards.forEach { a ->
                val live = a.program.start <= now && now < a.program.stop
                assertTrue(live || a.program.start - now in 0..3 * 3600L)
            }
            assertEquals("ls_tv_fav", TvFavorites.storageKey(null))
            assertEquals("ls_tv_fav:p1", TvFavorites.storageKey("p1"))
        }
    }
}
