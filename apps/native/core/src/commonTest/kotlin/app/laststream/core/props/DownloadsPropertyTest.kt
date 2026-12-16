package app.laststream.core.props

import app.laststream.core.model.DownloadErrorCode
import app.laststream.core.model.DownloadFormat
import app.laststream.core.model.DownloadItem
import app.laststream.core.model.DownloadMatch
import app.laststream.core.model.DownloadState
import app.laststream.core.model.Downloads
import app.laststream.core.model.InvalidTransitionException
import app.laststream.core.model.MediaType
import app.laststream.core.model.PlayAction
import app.laststream.core.model.PlaybackPolicy
import app.laststream.core.model.SourceMode
import app.laststream.core.model.StorageSpace
import app.laststream.core.model.StreamSource
import app.laststream.core.model.TitleSummary
import io.kotest.property.Arb
import io.kotest.property.arbitrary.arbitrary
import io.kotest.property.arbitrary.boolean
import io.kotest.property.arbitrary.element
import io.kotest.property.arbitrary.enum
import io.kotest.property.arbitrary.int
import io.kotest.property.arbitrary.list
import io.kotest.property.arbitrary.long
import io.kotest.property.arbitrary.orNull
import io.kotest.property.arbitrary.string
import io.kotest.property.checkAll
import io.kotest.property.forAll
import kotlinx.coroutines.test.runTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertTrue

/** Concept 9 — propriétés des téléchargements (machine d'états, file, formats) et de la lecture selon les sources. */
class DownloadsPropertyTest {
    private val item = arbitrary {
        val id = Arb.int(1..40).bind()
        DownloadItem(
            id = "movie:$id", title = TitleSummary("$id", MediaType.Movie, "T$id"),
            state = Arb.enum<DownloadState>().bind(), createdAt = Arb.long(0L..1000L).bind(), order = Arb.int(0..10).orNull().bind(),
            bytesDone = Arb.long(0L..1000L).bind(), bytesTotal = Arb.long(1L..1000L).orNull().bind(),
        )
    }

    @Test
    fun transitionsSuiventLaMachine() = runTest {
        checkAll(PROPS, item, Arb.enum<DownloadState>(), Arb.long(0L..10_000L)) { it, to, now ->
            if (Downloads.canTransition(it.state, to)) {
                val next = Downloads.transition(it, to, now)
                assertEquals(to, next.state)
                assertEquals(now, next.updatedAt)
                if (to == DownloadState.Running) assertTrue(next.startedAt != null)
            } else {
                assertFailsWith<InvalidTransitionException> { Downloads.transition(it, to, now) }
            }
            assertTrue(Downloads.TRANSITIONS.getValue(DownloadState.Done).isEmpty())
        }
    }

    @Test
    fun fileEtDeplacements() = runTest {
        checkAll(PROPS, Arb.list(item, 0..8), Arb.int(-2..2), Arb.boolean(), Arb.int(0..3)) { raw, by, top, concurrency ->
            val items = raw.distinctBy { it.id }
            val queue = Downloads.queue(items)
            assertTrue(queue.none { it.state == DownloadState.Done })
            assertEquals(items.size, queue.size + Downloads.finished(items).size)
            val target = queue.firstOrNull()?.id ?: return@checkAll
            val moved = Downloads.move(items, target, by, top)
            if (moved != null) {
                assertEquals(items.map { it.id }.toSet(), moved.map { it.id }.toSet())
                assertEquals(queue.size, Downloads.queue(moved).map { it.order }.distinct().size)
            }
            val start = Downloads.toStart(items, concurrency)
            assertTrue(start.all { it.state == DownloadState.Pending })
            assertTrue(start.size <= concurrency.coerceAtLeast(0))
        }
    }

    @Test
    fun choixDuFluxEtEntetes() = runTest {
        checkAll(PROPS, Arb.list(Arb.long(1L..50L), 1..6), Arb.long(0L..10_000L), Arb.long(1L..10_000L)) { sizes, start, total ->
            val streams = sizes.mapIndexed { i, s -> StreamSource("s$i", "l", "https://x/$i", "o", sizeBytes = s, filename = "f$i.mkv") }
            val wanted = streams.last()
            assertEquals(wanted.filename, Downloads.pick(streams, Downloads.matchOf(wanted))?.filename)
            assertEquals(streams.first(), Downloads.pick(streams, DownloadMatch()))
            assertEquals(total, Downloads.totalOf("bytes $start-${start + 1}/$total"))
            assertEquals(start, Downloads.startOf("bytes $start-${start + 1}/*"))
            val name = Downloads.fileNameOf("tv:1:2:3", Downloads.containerOf(wanted.filename))
            assertTrue(name.endsWith(".mkv") && '/' !in name && ':' !in name)
        }
    }

    @Test
    fun nouvelEssaiBorne() = runTest {
        forAll(PROPS, Arb.enum<DownloadErrorCode>(), Arb.int(0..10)) { code, attempts ->
            Downloads.retryable(code, attempts) == ((code == DownloadErrorCode.Network || code == DownloadErrorCode.LinkExpired) && attempts < Downloads.MAX_NETWORK_RETRIES)
        }
    }

    @Test
    fun formatsCoherents() = runTest {
        checkAll(PROPS, Arb.long(0L..(1L shl 42)), Arb.boolean(), item, Arb.long(0L..100_000L)) { n, french, it, speed ->
            val text = DownloadFormat.bytes(n, french)
            assertTrue(text.split(' ').size == 2, text)
            val pct = DownloadFormat.percent(it)
            assertTrue(pct == null || pct in 0..100)
            if (it.state == DownloadState.Done) assertEquals(100, pct)
            val (g, _) = DownloadFormat.gauge(StorageSpace(n, 1L shl 40))
            assertTrue(g in 0..100)
            val eta = DownloadFormat.etaSeconds(it, speed)
            assertTrue(eta == null || eta >= 0)
            assertTrue(DownloadFormat.duration(speed).isNotBlank())
            assertEquals(0L, DownloadFormat.speed(n, n + 1, 0))
            assertTrue(DownloadFormat.subtitle(it, french).length < 80)
        }
    }

    @Test
    fun lectureSelonLesSources() = runTest {
        checkAll(PROPS, Arb.int(0..3), Arb.int(0..3).orNull(), Arb.boolean().orNull(), Arb.boolean()) { servers, addons, owned, trailer ->
            val mode = PlaybackPolicy.decideMode(servers, addons)
            val action = PlaybackPolicy.playAction(mode, owned, trailer)
            if (mode == SourceMode.Open) assertEquals(PlayAction.Play, action)
            if (action == PlayAction.Trailer) assertTrue(trailer)
            if (mode == SourceMode.None) assertTrue(action != PlayAction.Play)
        }
    }

    @Test
    fun filtreEtFusion() = runTest {
        checkAll(PROPS, Arb.list(Arb.element("1", "2", "3", "4"), 0..4), Arb.boolean(), Arb.string(0..3)) { ownedIds, ownedOnly, x ->
            val owned = ownedIds.map { "movie:$it" }.toSet()
            val keep = PlaybackPolicy.homeFilter(SourceMode.Owned, ownedOnly, owned)
            val t = TitleSummary("1", MediaType.Movie, x)
            if (ownedOnly) assertEquals("1" in ownedIds, keep!!(t)) else assertEquals(null, keep)
            assertEquals(PlaybackPolicy.owns(owned, t), "movie:1" in owned)
            val a = StreamSource("a", "a", "u1", "o", score = 1.0)
            val b = StreamSource("b", "b", "u1", "o", score = 5.0)
            assertEquals(1, PlaybackPolicy.combine(listOf(a), listOf(b)).size)
        }
    }
}
