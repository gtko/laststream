package app.laststream.ui.screens.player

import app.laststream.core.model.StreamSource
import app.laststream.ui.screens.player.PlayerRemote.Action
import app.laststream.ui.screens.player.PlayerRemote.Focus
import app.laststream.ui.screens.player.PlayerRemote.Key
import io.kotest.property.Arb
import io.kotest.property.PropTestConfig
import io.kotest.property.arbitrary.arbitrary
import io.kotest.property.arbitrary.boolean
import io.kotest.property.arbitrary.numericDouble
import io.kotest.property.arbitrary.element
import io.kotest.property.arbitrary.int
import io.kotest.property.arbitrary.list
import io.kotest.property.arbitrary.long
import io.kotest.property.arbitrary.orNull
import io.kotest.property.arbitrary.set
import io.kotest.property.checkAll
import kotlinx.coroutines.runBlocking
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull
import kotlin.test.assertTrue

/** Concept 9 — propriétés du choix de la source et de la télécommande du lecteur. */
class PlayerLogicPropertyTest {
    private val props = PropTestConfig(seed = 20261215L, iterations = 300)

    private val source = arbitrary {
        val n = Arb.int(0..40).bind()
        StreamSource(
            id = "s$n",
            label = Arb.element(listOf("Film 2160p", "Film 4K HDR", "1080p WEB", "720p", "480p", "SD", "")).bind(),
            url = "https://cdn.test/$n",
            origin = "o",
            quality = Arb.element(listOf("2160p", "1080p", "720p", "4k", "")).orNull().bind(),
            score = Arb.numericDouble(0.0, 1000.0).bind(),
        )
    }

    @Test
    fun classementPermutationQuiRespecteLePlafond() = runBlocking<Unit> {
        checkAll(props, Arb.list(source, 0..12), Arb.element(listOf(0, 720, 1080, 2160))) { list, max ->
            val ranked = SourceChoice.rank(list, max)
            assertEquals(list.sortedBy { it.hashCode() }, ranked.sortedBy { it.hashCode() })
            val fits = ranked.map { max <= 0 || SourceChoice.heightOf(it) <= max }
            // Celles qui tiennent dans le plafond d'abord, puis par score décroissant dans chaque groupe.
            assertEquals(fits.sortedDescending(), fits)
            val tier = { s: StreamSource -> (max <= 0 || SourceChoice.heightOf(s) <= max) to SourceBalance.isBalanced(s, SourceBalance.MOVIE_MINUTES, SourceBalance.DEFAULT_MAX_KBPS) }
            ranked.zipWithNext().filter { (a, b) -> tier(a) == tier(b) }.forEach { (a, b) -> assertTrue(a.score >= b.score) }
            assertEquals(ranked.firstOrNull(), SourceChoice.best(list, max))
        }
    }

    @Test
    fun sourceSuivanteJamaisDejaEchouee() = runBlocking<Unit> {
        checkAll(props, Arb.list(source, 0..12), Arb.set(Arb.element((0..40).map { "s$it" }), 0..20)) { list, failed ->
            val next = SourceChoice.nextAfter(list, failed)
            if (next == null) assertTrue(list.all { it.id in failed }) else assertTrue(next.id !in failed)
        }
    }

    @Test
    fun tailleLisibleSeulementSiPositive() = runBlocking<Unit> {
        checkAll(props, Arb.long(-10L..50_000_000_000L).orNull(), Arb.boolean()) { bytes, fr ->
            val label = SourceChoice.sizeLabel(bytes, fr)
            assertEquals(bytes == null || bytes <= 0, label == null)
        }
    }

    @Test
    fun commandesMasqueesUneFlecheNeFaitQuAfficher() = runBlocking<Unit> {
        checkAll(props, Arb.element(Key.entries.filter { it != Key.Ok }), Arb.element(Focus.entries), Arb.boolean()) { key, focus, pending ->
            // Règle « comme Netflix » : commandes masquées, aucune flèche n'avance ni ne recule.
            assertEquals(Action.Reveal, PlayerRemote.key(key, uiShown = false, focus = focus, pending = pending))
        }
    }

    @Test
    fun okMasqueMetEnPause() = runBlocking<Unit> {
        checkAll(props, Arb.element(Focus.entries)) { focus ->
            assertEquals(Action.TogglePlay, PlayerRemote.key(Key.Ok, uiShown = false, focus = focus, pending = false))
        }
    }

    @Test
    fun avanceSeulementSurLaBarre() = runBlocking<Unit> {
        checkAll(props, Arb.element(Key.entries), Arb.boolean(), Arb.element(Focus.entries), Arb.boolean()) { key, shown, focus, pending ->
            val a = PlayerRemote.key(key, shown, focus, pending)
            if (a is Action.Seek) assertTrue(shown && focus == Focus.Seek && (key == Key.Left || key == Key.Right))
            if (a == null) assertTrue(key == Key.Ok && shown && focus == Focus.Control)
        }
    }

    @Test
    fun retourDansLOrdre() = runBlocking<Unit> {
        checkAll(props, Arb.boolean(), Arb.boolean()) { panel, shown ->
            val step = PlayerRemote.back(panel, shown)
            when {
                panel -> assertEquals(PlayerRemote.BackStep.Panel, step)
                shown -> assertEquals(PlayerRemote.BackStep.Hide, step)
                else -> assertEquals(PlayerRemote.BackStep.Leave, step)
            }
        }
    }

    @Test
    fun hauteurConnueOuZero() = runBlocking<Unit> {
        checkAll(props, source) { s ->
            assertTrue(SourceChoice.heightOf(s) in setOf(0, 360, 480, 576, 720, 1080, 1440, 2160))
            assertNull(SourceChoice.qualityTag(s.copy(quality = null, label = "", filename = null)))
        }
    }
}
