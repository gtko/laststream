package app.laststream.ui.screens.player

import app.laststream.core.model.MediaType
import app.laststream.core.model.PlayRequest
import app.laststream.core.model.TitleSummary
import app.laststream.core.repo.Settings
import app.laststream.player.PlayerState
import app.laststream.ui.screens.FakePlayerEngine
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertSame
import kotlin.test.assertTrue

private class InMemorySettings : Settings {
    private val map = mutableMapOf<String, String>()
    override fun get(key: String): String? = map[key]
    override fun set(key: String, value: String?) {
        if (value == null) map.remove(key) else map[key] = value
    }
}

class PlayerAdvancedLogicTest {
    private fun req(id: String = "m1", s: Int? = null, e: Int? = null) =
        PlayRequest(TitleSummary(id, MediaType.Movie, "Film $id", year = 2024), season = s, episode = e)

    // ---------- Mini-player ----------

    @Test
    fun miniPlayerGeometryAndSnap() {
        assertTrue(MiniPlayerLogic.isBarLayout(500f))
        assertFalse(MiniPlayerLogic.isBarLayout(1280f))
        assertEquals(280f, MiniPlayerLogic.miniWidth(900f))
        assertEquals(480f, MiniPlayerLogic.miniWidth(3000f))
        assertEquals(317f, MiniPlayerLogic.miniWidth(1440f))

        val mobile = MiniPlayerLogic.layout(400f, 800f, MiniCorner.BottomRight)
        assertTrue(mobile.bar)
        assertEquals(MiniPlayerLogic.BAR_HEIGHT, mobile.box.height)

        val br = MiniPlayerLogic.layout(1440f, 900f, MiniCorner.BottomRight)
        assertFalse(br.bar)
        assertTrue(br.box.left > 1000f && br.box.top > 600f)

        val tl = MiniPlayerLogic.layout(1440f, 900f, MiniCorner.TopLeft)
        assertEquals(MiniPlayerLogic.MARGIN, tl.box.left)
        assertEquals(MiniPlayerLogic.MARGIN, tl.box.top)

        assertEquals(MiniCorner.TopLeft, MiniPlayerLogic.snapCorner(100f, 100f, 1000f, 800f))
        assertEquals(MiniCorner.TopRight, MiniPlayerLogic.snapCorner(900f, 100f, 1000f, 800f))
        assertEquals(MiniCorner.BottomLeft, MiniPlayerLogic.snapCorner(100f, 700f, 1000f, 800f))
        assertEquals(MiniCorner.BottomRight, MiniPlayerLogic.snapCorner(900f, 700f, 1000f, 800f))

        val clamped = MiniPlayerLogic.clampBox(MiniRect(-50f, 950f, 300f, 169f), 1000f, 800f)
        assertEquals(0f, clamped.left)
        assertEquals(631f, clamped.top)

        assertEquals(MiniExitMode.Minimize, MiniPlayerLogic.exitMode(canMinimize = true, enabled = true, paused = false, ended = false))
        assertEquals(MiniExitMode.Close, MiniPlayerLogic.exitMode(canMinimize = true, enabled = true, paused = true, ended = false))
        assertEquals(MiniExitMode.Close, MiniPlayerLogic.exitMode(canMinimize = true, enabled = false, paused = false, ended = false))
        assertEquals(MiniCorner.TopLeft, MiniCorner.fromCode("tl"))
        assertEquals(MiniCorner.BottomRight, MiniCorner.fromCode("unknown"))
    }

    @Test
    fun miniPlayerStateLifecycle() {
        var persisted: MiniCorner? = null
        val state = MiniPlayerState(MiniCorner.BottomRight) { persisted = it }
        val eng1 = FakePlayerEngine().apply { mutableState.value = PlayerState(paused = false, started = true) }
        val r1 = req("m1")

        assertTrue(state.minimize(r1, eng1, "S1 · É1"))
        assertFalse(state.minimize(r1, eng1, "S1 · É1"))
        assertTrue(state.minimized)
        assertTrue(state.owns(eng1))

        state.togglePlay()
        assertTrue(eng1.state.value.paused)

        state.moveToCorner(MiniCorner.TopRight)
        assertEquals(MiniCorner.TopRight, state.corner)
        assertEquals(MiniCorner.TopRight, persisted)

        assertEquals(r1, state.expand())
        assertFalse(state.minimized)
        assertSame(eng1, state.takeEngine(r1))
        assertNull(state.active)

        val eng2 = FakePlayerEngine()
        state.minimize(r1, eng2)
        // Taking for a different title closes previous engine.
        assertNull(state.takeEngine(req("m2")))
        assertNull(state.active)

        // Closing releases active engine.
        val eng3 = FakePlayerEngine()
        state.minimize(r1, eng3)
        state.close()
        assertNull(state.active)
        assertFalse(state.minimized)
    }

    // ---------- Scrub Thumbs ----------

    @Test
    fun scrubThumbLogicAndCache() {
        assertEquals(0, ScrubThumbLogic.bucketOf(-5.0))
        assertEquals(0, ScrubThumbLogic.bucketOf(Double.NaN))
        assertEquals(3, ScrubThumbLogic.bucketOf(34.5))
        assertEquals(35.0, ScrubThumbLogic.bucketTime(3, 120.0))
        assertEquals(99.0, ScrubThumbLogic.bucketTime(10, 100.0))

        assertTrue(
            ScrubThumbLogic.shouldSeek(
                ScrubSeekState(nowMs = 500, bucket = 2, lastMoveAtMs = 300, lastSeekAtMs = 200, pendingBucket = null, cached = false),
            ),
        )
        assertFalse(
            ScrubThumbLogic.shouldSeek(
                ScrubSeekState(nowMs = 500, bucket = 2, lastMoveAtMs = 450, lastSeekAtMs = 200, pendingBucket = null, cached = false),
            ),
        )
        assertFalse(
            ScrubThumbLogic.shouldSeek(
                ScrubSeekState(nowMs = 500, bucket = 2, lastMoveAtMs = 300, lastSeekAtMs = 400, pendingBucket = null, cached = false),
            ),
        )
        assertFalse(
            ScrubThumbLogic.shouldSeek(
                ScrubSeekState(nowMs = 500, bucket = 2, lastMoveAtMs = 300, lastSeekAtMs = 200, pendingBucket = 2, cached = false),
            ),
        )
        assertFalse(
            ScrubThumbLogic.shouldSeek(
                ScrubSeekState(nowMs = 500, bucket = 2, lastMoveAtMs = 300, lastSeekAtMs = 200, pendingBucket = null, cached = true),
            ),
        )

        assertTrue(ScrubThumbLogic.thumbsAllowed(ScrubThumbContext(enabled = true, hasSource = true, durationSec = 120.0, bandwidthKbps = 8000)))
        assertFalse(ScrubThumbLogic.thumbsAllowed(ScrubThumbContext(enabled = false, hasSource = true, durationSec = 120.0)))
        assertFalse(ScrubThumbLogic.thumbsAllowed(ScrubThumbContext(enabled = true, hasSource = true, durationSec = 20.0)))
        assertFalse(ScrubThumbLogic.thumbsAllowed(ScrubThumbContext(enabled = true, hasSource = true, durationSec = 120.0, bandwidthKbps = 1500)))
        assertFalse(ScrubThumbLogic.thumbsAllowed(ScrubThumbContext(enabled = true, hasSource = true, durationSec = 120.0, torrentBuffering = true)))

        assertEquals(240 to 135, ScrubThumbLogic.thumbSize(0, 0))
        assertEquals(240 to 135, ScrubThumbLogic.thumbSize(1920, 1080))
        assertEquals(101 to 180, ScrubThumbLogic.thumbSize(1080, 1920))
        assertEquals(0f, ScrubThumbLogic.clampPreviewX(10f, 500f, 200f))
        assertEquals(300f, ScrubThumbLogic.clampPreviewX(490f, 500f, 200f))

        val cache = ScrubFrameCache<String>(capacity = 2)
        cache.set(1, "f1")
        cache.set(5, "f5")
        assertTrue(cache.has(1))
        assertEquals("f1", cache.get(1)) // refreshes 1 -> 5 becomes oldest
        cache.set(10, "f10") // evicts 5
        assertEquals(2, cache.size)
        assertFalse(cache.has(5))
        assertEquals(10 to "f10", cache.nearest(8))
        cache.clear()
        assertEquals(0, cache.size)
        assertNull(cache.nearest(1))
    }

    // ---------- Sensitive Scene Filter ----------

    @Test
    fun sensitiveSceneFilterAndGate() {
        assertEquals(SensitiveLevel.Strict, SensitiveLevel.defaultForProfile(isKid = true))
        assertEquals(SensitiveLevel.Off, SensitiveLevel.defaultForProfile(isKid = false))

        val segments = listOf(
            SensitiveSegment(10.0, 20.0, SensitiveCategory.Violence, severity = 2),
            SensitiveSegment(15.0, 25.0, SensitiveCategory.Gore, severity = 3),
        )
        assertFalse(SensitiveSceneFilter.evaluate(12.0, segments, SensitiveLevel.Off).hidden)
        assertFalse(SensitiveSceneFilter.evaluate(12.0, segments, SensitiveLevel.Mild).hidden)

        val mod = SensitiveSceneFilter.evaluate(16.0, segments, SensitiveLevel.Moderate, preferSkip = true)
        assertTrue(mod.hidden)
        assertEquals(SensitiveAction.Skip, mod.action)
        assertEquals(listOf(SensitiveCategory.Violence, SensitiveCategory.Gore), mod.reasons)
        assertEquals(25.0, mod.skipToSec)

        val blurOnlyViolence = SensitiveSceneFilter.evaluate(
            16.0,
            segments,
            SensitiveLevel.Strict,
            enabledCategories = setOf(SensitiveCategory.Violence),
            preferSkip = false,
        )
        assertEquals(SensitiveAction.Blur, blurOnlyViolence.action)
        assertEquals(listOf(SensitiveCategory.Violence), blurOnlyViolence.reasons)

        val gate = SceneGate(holdMs = 2000L)
        val d1 = gate.push(listOf(SensitiveCategory.Nudity), 1000L)
        assertTrue(d1.hidden)
        assertEquals(listOf(SensitiveCategory.Nudity), d1.reasons)
        val d2 = gate.push(listOf(SensitiveCategory.Violence), 2500L)
        assertTrue(d2.hidden)
        assertEquals(listOf(SensitiveCategory.Nudity, SensitiveCategory.Violence), d2.reasons)
        assertTrue(gate.state(4499L).hidden)
        assertFalse(gate.state(4500L).hidden)
        gate.push(listOf(SensitiveCategory.Drugs), 5000L)
        gate.reset()
        assertFalse(gate.state(5100L).hidden)

        SensitiveCategory.entries.forEach { cat ->
            assertTrue(SensitiveSceneFilter.categoryLabel(cat, french = true).isNotBlank())
            assertTrue(SensitiveSceneFilter.categoryLabel(cat, french = false).isNotBlank())
        }
    }

    // ---------- Words SRS & Repository ----------

    @Test
    fun wordsSrsSchedulingAndRepository() {
        val now = 1_000_000L
        val s0 = WordsSrs.newSrs(now)
        assertEquals(now, s0.dueMs)
        assertEquals("en|ephemeral", WordsSrs.cardId("«Ephemeral!»", "EN"))
        assertEquals("Ephemeral", WordsSrs.lookupForm("«Ephemeral!»"))

        // Learning phase: Good -> 10 min, second Good -> 1 day, Easy -> 4 days, Again -> 1 min
        val g1 = WordsSrs.schedule(s0, ReviewGrade.Good, now)
        assertEquals(0, g1.intervalDays)
        assertEquals(1, g1.reps)
        val g2 = WordsSrs.schedule(g1, ReviewGrade.Good, now)
        assertEquals(1, g2.intervalDays)
        val easy = WordsSrs.schedule(s0, ReviewGrade.Easy, now)
        assertEquals(4, easy.intervalDays)
        val hard = WordsSrs.schedule(g2, ReviewGrade.Hard, now)
        assertTrue(hard.intervalDays >= 2 && hard.ease < g2.ease)
        val goodRev = WordsSrs.schedule(g2, ReviewGrade.Good, now)
        assertTrue(goodRev.intervalDays >= 2)
        val easyRev = WordsSrs.schedule(g2, ReviewGrade.Easy, now)
        assertTrue(easyRev.intervalDays >= 3 && easyRev.ease > g2.ease)
        val againRev = WordsSrs.schedule(g2, ReviewGrade.Again, now)
        assertEquals(0, againRev.intervalDays)
        assertEquals(1, againRev.lapses)

        val store = InMemorySettings()
        val repo = WordsNotebookRepository(store)
        val added = repo.addWord(
            word = "serendipity",
            lang = "en",
            sentence = "Pure serendipity brought us here.",
            sentenceTr = "Un pur hasard nous a amenés ici.",
            senses = listOf("Heureux hasard"),
            title = "Inception",
            mediaKey = "m1",
            timeSec = 42.0,
            nowMs = now,
        )
        assertTrue(repo.contains("Serendipity", "en"))
        assertEquals(1, repo.due(now).size)
        assertEquals("10 min", WordsSrs.delayLabel(added, ReviewGrade.Good, now, french = true))
        assertEquals("4 days", WordsSrs.delayLabel(added, ReviewGrade.Easy, now, french = false))

        // Highlight parts
        val parts = WordsSrs.highlightWordParts("Pure serendipity!", "serendipity")
        assertTrue(parts.any { it.highlighted && it.text.contains("serendipity") })

        // Updating existing word preserves SRS
        val reviewed = repo.review(added.id, ReviewGrade.Easy, now)
        assertNotNull(reviewed)
        assertEquals(4, reviewed.srs.intervalDays)
        val updated = repo.addWord(word = "serendipity", lang = "en", sentence = "New quote", nowMs = now + 100)
        assertEquals(4, updated.srs.intervalDays)

        // Reload from store
        val reloaded = WordsNotebookRepository(store)
        assertEquals(1, reloaded.list().size)
        reloaded.delete(added.id)
        assertTrue(reloaded.list().isEmpty())
    }
}
