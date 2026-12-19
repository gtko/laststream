package app.laststream.ui.shell

import androidx.compose.ui.graphics.toAwtImage
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.test.ComposeUiTest
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.performMouseInput
import androidx.compose.ui.test.isFocused
import androidx.compose.ui.semantics.SemanticsNode
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performKeyInput
import androidx.compose.ui.test.pressKey
import androidx.compose.ui.test.runDesktopComposeUiTest
import app.laststream.core.Platform
import app.laststream.core.i18n.Strings
import app.laststream.ui.App
import app.laststream.ui.design.LsMorph
import app.laststream.ui.design.LsTvWidth
import java.awt.image.BufferedImage
import java.io.File
import javax.imageio.ImageIO
import kotlin.test.Test
import kotlin.test.assertTrue
import kotlin.time.Duration.Companion.minutes

/**
 * Transition partagée affiche → fiche dans la vraie coque (viewMorph.ts) : au clic d'une vignette, des images
 * intermédiaires existent (ni l'accueil, ni la fiche) pendant 460 ms, puis la fiche ; Retour refait le chemin inverse.
 * Les images sont écrites dans build/screens/morph-*.png pour les comparer à l'effet du web.
 */
@OptIn(ExperimentalTestApi::class)
class ArtMorphTransitionTest {
    private val out = File(System.getProperty("screens.out") ?: "build/screens").apply { mkdirs() }
    private val art = System.getProperty("gallery.art")?.let(::File)

    private fun ComposeUiTest.settle(ms: Long) = repeat((ms / 50).toInt()) {
        mainClock.advanceTimeBy(50)
        Thread.sleep(10)
    }

    private fun ComposeUiTest.shot(name: String): BufferedImage {
        waitForIdle()
        val img = onRoot().captureToImage().toAwtImage()
        ImageIO.write(img, "png", File(out, "morph-$name.png"))
        return img
    }

    /** Part des pixels (échantillonnés) qui diffèrent nettement entre deux images. */
    private fun diff(a: BufferedImage, b: BufferedImage): Double {
        var n = 0
        var d = 0
        for (y in 0 until minOf(a.height, b.height) step 6) for (x in 0 until minOf(a.width, b.width) step 6) {
            n++
            val p = a.getRGB(x, y)
            val q = b.getRGB(x, y)
            val delta = (0..2).sumOf { s -> kotlin.math.abs(((p shr (s * 8)) and 0xff) - ((q shr (s * 8)) and 0xff)) }
            if (delta > 40) d++
        }
        return d.toDouble() / n
    }

    /**
     * [prepare] amène le focus sur la vignette (TV : l'aperçu du haut s'ouvre, il est aussi là au retour) ; l'image de
     * référence de l'accueil est prise ensuite. Attentes courtes : 460 ms de transition, puis 540 ms d'arrivée des textes.
     */
    private fun run(
        platform: Platform, w: Int, h: Int, tag: String,
        prepare: ComposeUiTest.() -> Unit = {}, peekMs: Long = 0, open: ComposeUiTest.() -> Unit, back: ComposeUiTest.() -> Unit,
    ) =
        runDesktopComposeUiTest(w, h, testTimeout = 5.minutes) {
            mainClock.autoAdvance = false
            Strings.current = Strings.fr
            val graph = CaptureGraph(art)
            setContent { App(platform, graph, tvWidth = LsTvWidth.SMALL) }
            settle(2000)
            prepare()
            settle(peekMs)
            val home = shot("$tag-0-accueil")
            open()
            mainClock.advanceTimeBy(16)
            mainClock.advanceTimeBy(LsMorph.ART_MS / 2L)
            val mid = shot("$tag-1-milieu")
            settle(SETTLE_MS)
            val fiche = shot("$tag-2-fiche")
            assertTrue(diff(home, fiche) > 0.2, "la fiche remplace l'accueil")
            assertTrue(diff(mid, home) > 0.05 && diff(mid, fiche) > 0.05, "image intermédiaire pendant la transition")
            back()
            mainClock.advanceTimeBy(16)
            mainClock.advanceTimeBy(LsMorph.ART_MS / 2L)
            val midBack = shot("$tag-3-retour-milieu")
            settle(SETTLE_MS + peekMs)
            val again = shot("$tag-4-retour")
            assertTrue(diff(midBack, fiche) > 0.05 && diff(midBack, again) > 0.05, "image intermédiaire au retour")
            assertTrue(diff(again, home) < 0.2, "retour à l'accueil")
        }

    private companion object {
        const val SETTLE_MS = 900L

        /** Aperçu TV (TvPeekRules.OPEN_MS) posé avant chaque image de l'accueil. */
        const val PEEK_MS = 1300L
    }

    /** Carte de la rangée « Tendances aujourd'hui » (la plus basse des cartes qui portent ce titre). */
    private fun ComposeUiTest.trendingCard(title: String) =
        onAllNodes(hasText(title)).fetchSemanticsNodes().filter { it.boundsInRoot.bottom < 1380f }.maxBy { it.boundsInRoot.top }.id

    private fun ComposeUiTest.focusedTexts(): String {
        fun collect(n: SemanticsNode): List<String> =
            (n.config.getOrNull(SemanticsProperties.Text)?.map { it.text } ?: emptyList()) +
                (n.config.getOrNull(SemanticsProperties.ContentDescription) ?: emptyList()) + n.children.flatMap(::collect)
        return onAllNodes(isFocused(), useUnmergedTree = true).fetchSemanticsNodes().flatMap(::collect).joinToString(" | ")
    }

    @Test
    fun sourisBureau() = run(
        Platform.Desktop, 1440, 1500, "bureau",
        prepare = {
            // « Tendances » vient après Reprendre, les amis, les scènes, les chaînes et les rangées sociales
            // (ordre homeBlocks.ts) : on fait défiler l'accueil jusqu'à elle, comme à la molette.
            repeat(40) {
                val cards = onAllNodes(hasText("Nuit polaire") and hasClickAction()).fetchSemanticsNodes()
                if (cards.any { it.boundsInRoot.top > 120f && it.boundsInRoot.bottom < 1380f }) return@repeat
                onRoot().performMouseInput { moveTo(center); scroll(2f) }
                settle(300)
            }
            settle(600)
        },
        open = {
            val id = trendingCard("Nuit polaire")
            onAllNodes(hasText("Nuit polaire")).fetchSemanticsNodes().indexOfFirst { it.id == id }
                .let { onAllNodes(hasText("Nuit polaire"))[it].performClick() }
        },
        back = { onRoot().performKeyInput { pressKey(Key.Escape) } },
    )

    @Test
    fun telecommandeTv() = run(
        Platform.AndroidTv, 1280, 720, "tv",
        prepare = {
            // Première vignette d'affiche atteinte au D-pad (la rangée « Reprendre » lance la lecture, pas la fiche).
            val poster = Regex("(Film|Série) · \\d{4}")
            repeat(8) {
                if (poster.containsMatchIn(focusedTexts())) return@repeat
                onRoot().performKeyInput { pressKey(Key.DirectionDown) }
                settle(400)
            }
            assertTrue(poster.containsMatchIn(focusedTexts()), "focus sur une affiche : ${focusedTexts()}")
        },
        peekMs = PEEK_MS,
        open = { onRoot().performKeyInput { pressKey(Key.Enter) } },
        back = { onRoot().performKeyInput { pressKey(Key.Escape) } },
    )
}
