package app.laststream.ui.design

import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.semantics.SemanticsNode
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.ComposeUiTest
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.isFocused
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performKeyInput
import androidx.compose.ui.test.pressKey
import androidx.compose.ui.test.runDesktopComposeUiTest
import app.laststream.core.Platform
import app.laststream.core.i18n.Strings
import app.laststream.ui.App
import app.laststream.ui.screens.FakePlayerEngine
import app.laststream.ui.screens.player.LocalPlayerEngineFactory
import app.laststream.ui.shell.CaptureGraph
import java.io.File
import kotlin.math.ceil
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNotEquals
import kotlin.test.assertTrue
import kotlin.time.Duration.Companion.seconds

/**
 * Fluidité de l'interface TV à la télécommande (apps/native/docs/performance.md) : accueil → rangées (gauche/droite,
 * bas) → fiche → Retour, mesuré après un premier passage de chauffe (JIT).
 *
 * Mesures écrites dans build/perf/ui-fluidity.json, comparées aux seuils de config/perf-budget.json par le job `perf` :
 *  - durée de production de chaque image (composition + mise en page + dessin Skia logiciel), en ms, p50/p95/p99 : c'est
 *    le travail du fil d'interface, indépendant de la synchro verticale ;
 *  - durée de traitement d'une touche (recherche du focus, lancement des animations), médiane ;
 *  - recompositions par pas de focus horizontal dans une rangée, par zone (cartes, rangées, accueil, coque) : un pas ne
 *    doit recomposer que les cartes qui changent d'état, jamais toute la page. Valeurs déterministes, seuils stricts.
 */
@OptIn(ExperimentalTestApi::class)
class UiFluidityTest {
    private val frameMs = 16L
    private val frameTimes = ArrayList<Double>()
    private val inputTimes = ArrayList<Double>()
    private var measuring = false

    /** Avance d'une image et chronomètre son calcul. */
    private fun ComposeUiTest.frame() {
        val t0 = System.nanoTime()
        mainClock.advanceTimeBy(frameMs)
        val ms = (System.nanoTime() - t0) / 1e6
        if (measuring) frameTimes += ms
    }

    private fun ComposeUiTest.frames(ms: Long) = repeat((ms / frameMs).toInt()) { frame() }

    /** Touche de télécommande puis 400 ms d'images (animations de focus : 200 ms sur TV). */
    private fun ComposeUiTest.press(key: Key) {
        val t0 = System.nanoTime()
        onRoot().performKeyInput { pressKey(key) }
        if (measuring) inputTimes += (System.nanoTime() - t0) / 1e6
        frames(400)
        waitForIdle()
        if (trace) println("$key → ${focusedText()}")
    }
    private val trace = System.getProperty("perf.trace") != null

    private fun ComposeUiTest.focusedText(): String {
        val nodes = onAllNodes(isFocused(), useUnmergedTree = true).fetchSemanticsNodes()
        fun collect(n: SemanticsNode): List<String> =
            (n.config.getOrNull(SemanticsProperties.Text)?.map { it.text } ?: emptyList()) +
                (n.config.getOrNull(SemanticsProperties.ContentDescription) ?: emptyList()) +
                n.children.flatMap(::collect)
        return nodes.flatMap(::collect).joinToString(" | ")
    }

    private fun ComposeUiTest.waitText(text: String, present: Boolean = true) {
        repeat(60) {
            if (onAllNodes(hasText(text, substring = true)).fetchSemanticsNodes().isNotEmpty() == present) return
            frames(100)
        }
        val texts = onAllNodes(hasText("", substring = true)).fetchSemanticsNodes()
            .flatMap { n -> n.config.getOrNull(SemanticsProperties.Text)?.map { it.text }.orEmpty() }
        error("« $text » ${if (present) "absent" else "toujours affiché"} ; textes : ${texts.take(40)} ; focus : ${focusedText()}")
    }

    private fun ComposeUiTest.moveUntil(key: Key, text: String, max: Int = 6) {
        repeat(max) {
            if (focusedText().contains(text)) return
            press(key)
        }
        assertTrue(focusedText().contains(text), "focus attendu sur « $text » : ${focusedText()}")
    }

    /** Recompositions cumulées par zone pendant les pas horizontaux, et nombre de pas. */
    private val stepCounts = HashMap<String, Int>()
    private var steps = 0

    /** Pas de focus horizontal : vérifie que le focus a bougé et compte les recompositions qu'il a causées. */
    private fun ComposeUiTest.step(key: Key) {
        val before = focusedText()
        PerfProbe.reset()
        press(key)
        val after = focusedText()
        assertNotEquals(before, after, "le focus doit changer ($key)")
        if (measuring) {
            PerfProbe.counts().forEach { (zone, n) -> stepCounts[zone] = (stepCounts[zone] ?: 0) + n }
            steps++
        }
    }

    private fun ComposeUiTest.scenario() {
        // Accueil : focus sur « Lecture » de la une, puis Reprendre, puis Tendances.
        waitText("Bande-annonce")
        assertTrue(focusedText().contains("Lecture"), "focus initial sur Lecture : ${focusedText()}")
        // Bas jusqu'à « Tendances aujourd'hui » (après la une, Reprendre, À regarder plus tard, Amis, Services, Mes chaînes) :
        // selon la largeur des rangées au-dessus, le focus y entre sur l'une des premières affiches, puis gauche jusqu'à la première.
        repeat(12) {
            val f = focusedText()
            // « Reprendre » montre aussi ces titres, avec leur avancement (35 %).
            if ('%' !in f && (f.contains("Les Gardiens du phare") || f.contains("Le Dernier Cartographe") || f.contains("Big Buck Bunny"))) return@repeat
            press(Key.DirectionDown)
        }
        moveUntil(Key.DirectionLeft, "Les Gardiens du phare")
        repeat(6) { step(Key.DirectionRight) }
        repeat(2) { step(Key.DirectionLeft) }
        // Rangée suivante (Top 10), quelques pas.
        val before = focusedText()
        press(Key.DirectionDown)
        assertNotEquals(before, focusedText(), "rangée suivante")
        repeat(3) { step(Key.DirectionRight) }
        // Fiche puis Retour : la fiche remplace l'accueil, Retour rend le focus à la carte.
        val card = focusedText()
        press(Key.Enter)
        frames(800)
        waitText("Top 10 films", present = false)
        press(Key.Escape)
        frames(800)
        waitText("Top 10 films")
        assertEquals(card, focusedText(), "focus rendu à la carte après Retour")
    }

    @Test
    fun navigationTelecommande() = runDesktopComposeUiTest(1280, 720, testTimeout = 300.seconds) {
        mainClock.autoAdvance = false
        Strings.current = Strings.fr
        PerfProbe.enabled = true
        try {
            // Deux passages identiques : l'app est recréée (état et mémoire du focus neufs), la JVM reste chaude.
            var pass by mutableIntStateOf(0)
            setContent {
                CompositionLocalProvider(LocalPlayerEngineFactory provides { FakePlayerEngine() }) {
                    key(pass) { App(Platform.AndroidTv, remember { CaptureGraph(null) }, tvWidth = LsTvWidth.SMALL) }
                }
            }
            frames(1500)
            scenario() // chauffe : classes chargées, JIT
            pass = 1
            frames(1500)
            measuring = true
            scenario()
        } finally {
            PerfProbe.enabled = false
        }

        fun pct(values: List<Double>, p: Double): Double {
            val sorted = values.sorted()
            return sorted[(ceil(p / 100 * sorted.size).toInt() - 1).coerceIn(0, sorted.lastIndex)]
        }
        fun perStep(zone: String) = (stepCounts[zone] ?: 0).toDouble() / steps
        val result = linkedMapOf(
            "ui.frame.p50Ms" to pct(frameTimes, 50.0),
            "ui.frame.p95Ms" to pct(frameTimes, 95.0),
            "ui.frame.p99Ms" to pct(frameTimes, 99.0),
            "ui.input.p50Ms" to pct(inputTimes, 50.0),
            "ui.recompose.cardsPerFocusStep" to perStep(PerfZones.CARD),
            "ui.recompose.rowItemsPerFocusStep" to perStep(PerfZones.ROW_ITEM),
            "ui.recompose.rowsPerFocusStep" to perStep(PerfZones.ROW),
            "ui.recompose.homePerFocusStep" to perStep(PerfZones.HOME),
            "ui.recompose.shellPerFocusStep" to perStep(PerfZones.SHELL),
        )
        val json = result.entries.joinToString(",\n", "{\n", "\n}\n") { (k, v) -> "  \"$k\": ${"%.3f".format(java.util.Locale.ROOT, v)}" }
        val out = File(System.getProperty("perf.out") ?: "build/perf").apply { mkdirs() }
        File(out, "ui-fluidity.json").writeText(json)
        println("Fluidité (${frameTimes.size} images, $steps pas de focus) :\n$json")
        assertTrue(steps >= 10, "pas de focus mesurés : $steps")
    }
}
