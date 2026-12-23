package app.laststream.ui.screens.player

import app.laststream.core.model.SensitiveCategory
import app.laststream.core.repo.SensitiveScenes
import app.laststream.player.PlayerState
import app.laststream.ui.screens.FakePlayerEngine
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.cancelAndJoin
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.runTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

/** Analyse factice : une image rouge contient du sang. */
internal class FakeSensitiveScenes(override val supported: Boolean = true, private val broken: Boolean = false) : SensitiveScenes {
    override val downloadBytes = 44_000_000L
    var closed = 0
    override suspend fun prepare(onProgress: (Long, Long) -> Unit) {
        check(!broken) { "model" }
        onProgress(downloadBytes, downloadBytes)
    }
    override suspend fun flagged(argb: IntArray, wanted: Set<SensitiveCategory>): Set<SensitiveCategory> =
        if (argb[0] and 0xFFFFFF == 0xFF0000) wanted intersect setOf(SensitiveCategory.Blood) else emptySet()
    override fun close() { closed++ }
}

internal val RED = IntArray(224 * 224) { 0xFFFF0000.toInt() }
internal val GREY = IntArray(224 * 224) { 0xFF808080.toInt() }

/** Boucle d'analyse pendant la lecture : quand le masque tombe, reste et se lève. */
@OptIn(ExperimentalCoroutinesApi::class)
class SensitiveWatchTest {
    private val engine = FakePlayerEngine(PlayerState(started = true, paused = false, positionSec = 100.0)).apply { sample = GREY }
    private val scenes = FakeSensitiveScenes()
    private val blood = setOf(SensitiveCategory.Blood)
    private var fails = 0

    private fun TestScope.watch(s: SensitiveScenes = scenes) = SensitiveWatch(engine, s) { testScheduler.currentTime + 1_000_000 }

    private fun TestScope.play(ms: Long) = repeat((ms / 100).toInt()) {
        val s = engine.mutableState.value
        if (!s.paused) engine.mutableState.value = s.copy(positionSec = s.positionSec + 0.1)
        advanceTimeBy(100)
    }

    private fun watching(s: SensitiveScenes = scenes, block: TestScope.(SensitiveWatch) -> Unit) = runTest {
        val w = watch(s)
        val job = launch { w.run(blood) { fails++ } }
        block(w)
        job.cancelAndJoin()
        assertFalse(w.hidden, "masque levé en quittant")
    }

    @Test
    fun laSceneEstMasqueePuisRendue() = watching { w ->
        play(1_000)
        assertFalse(w.hidden)
        engine.sample = RED
        play(500)
        assertTrue(w.hidden)
        assertEquals(blood, w.decision.reasons)
        assertEquals(SensitiveBlur.COLS * SensitiveBlur.ROWS, w.blurred.size)
        assertTrue(w.blurred.all { it == 0xFFFF0000.toInt() })
        engine.sample = GREY
        play(1_000)
        assertTrue(w.hidden, "tenu deux secondes après la dernière image signalée")
        play(1_700)
        assertFalse(w.hidden)
        assertEquals(0, fails)
    }

    @Test
    fun afficherNeVautQuePourLaSceneEnCours() = watching { w ->
        engine.sample = RED
        play(500)
        w.reveal()
        play(1_000)
        assertFalse(w.hidden)
        engine.sample = GREY
        play(3_000)
        engine.sample = RED
        play(500)
        assertTrue(w.hidden, "la scène suivante est de nouveau masquée")
    }

    /** Une pause sur une scène masquée ne la découvre pas, et n'analyse pas en boucle la même image. */
    @Test
    fun laPauseGardeLeMasque() = watching { w ->
        engine.sample = RED
        play(500)
        engine.setPaused(true)
        play(500)
        val before = engine.samples
        play(10_000)
        assertTrue(w.hidden)
        assertEquals(before, engine.samples)
        engine.sample = GREY
        engine.seek(900.0)
        play(500)
        assertFalse(w.hidden, "saut : la scène d'avant est oubliée")
    }

    @Test
    fun uneImageIllisibleEstAnnonceeUneFois() = watching { w ->
        engine.sample = null
        play(30_000)
        assertEquals(1, fails)
        assertFalse(w.hidden)
        engine.sample = RED
        play(500)
        assertTrue(w.hidden, "l'analyse reprend dès qu'une image revient")
    }

    @Test
    fun rienTantQueLaLectureNAPasCommence() = watching {
        engine.mutableState.value = PlayerState()
        play(2_000)
        assertEquals(0, engine.samples)
    }

    @Test
    fun sansModeleOuSansChoixRienNeTourne() = runTest {
        watch(FakeSensitiveScenes(broken = true)).run(blood) { fails++ }
        assertEquals(1, fails)
        watch().run(emptySet()) { fails++ }
        watch(FakeSensitiveScenes(supported = false)).run(blood) { fails++ }
        assertEquals(1, fails)
        assertEquals(0, engine.samples + scenes.closed)
    }
}
