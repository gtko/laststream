package app.laststream.ui.tvnav

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsNode
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.ComposeUiTest
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.isFocused
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performKeyInput
import androidx.compose.ui.test.pressKey
import androidx.compose.ui.test.runDesktopComposeUiTest
import app.laststream.core.Platform
import app.laststream.core.i18n.Strings
import app.laststream.core.repo.AppGraph
import app.laststream.ui.App
import app.laststream.ui.design.LsTvWidth
import app.laststream.ui.nav.Route
import app.laststream.ui.screens.FakePlayerEngine
import app.laststream.ui.screens.player.LocalPlayerEngineFactory
import app.laststream.ui.shell.CaptureGraph
import java.io.File
import kotlin.test.fail
import kotlin.time.Duration.Companion.minutes

internal const val TV_W = 1280
internal const val TV_H = 720

/** Pas de l'horloge virtuelle : assez long pour un parcours rapide, assez court pour laisser vivre les animations. */
private const val STEP_MS = 120L

/** Élément focalisé vu par la télécommande : son texte, sa place entière et la part vraiment visible à l'écran. */
internal data class Stop(val id: Int, val label: String, val box: Rect, val shown: Rect) {
    val lost: Boolean get() = id < 0 || box.width >= TV_W * 0.9f && box.height >= TV_H * 0.9f
    val visible: Boolean
        get() = shown.height >= minOf(box.height, TV_H * 0.75f) * 0.9f && shown.width >= minOf(box.width, TV_W * 0.75f) * 0.9f
    override fun toString() = "« $label » (${box.left.toInt()},${box.top.toInt()} ${box.width.toInt()}×${box.height.toInt()})"
}

/**
 * Parcours d'un écran aux flèches, comme `npm run tvnav` du web : on descend de ligne en ligne, chaque ligne est suivie
 * vers la droite puis vers la gauche. Chaque règle non tenue devient un défaut :
 * - le focus existe toujours, et l'élément choisi est entièrement visible ;
 * - Droite et Gauche restent sur la ligne (jamais un saut vers une autre rangée) ;
 * - Gauche au début d'une ligne mène au menu, Droite en revient au même endroit ;
 * - Bas puis Haut parcourent toute la page, et tout élément focalisable est atteint.
 */
@OptIn(ExperimentalTestApi::class)
internal class TvWalker(private val ui: ComposeUiTest, private val screen: String) {
    val problems = LinkedHashSet<String>()
    private val reached = HashSet<String>()
    private val seen = LinkedHashMap<String, String>()
    private val trace = StringBuilder()

    fun settle(ms: Long) {
        repeat((ms / STEP_MS).toInt()) {
            ui.mainClock.advanceTimeBy(STEP_MS)
            Thread.sleep(2)
        }
        ui.waitForIdle()
    }

    private fun texts(n: SemanticsNode): List<String> =
        (n.config.getOrNull(SemanticsProperties.ContentDescription) ?: emptyList()) +
            (n.config.getOrNull(SemanticsProperties.Text)?.map { it.text } ?: emptyList()) +
            n.children.flatMap(::texts)

    private fun label(n: SemanticsNode) = texts(n).filter { it.isNotBlank() }.take(3).joinToString(" | ").take(60).ifEmpty { "sans texte #${n.id}" }

    private fun box(n: SemanticsNode) = Rect(n.positionInRoot, Size(n.size.width.toFloat(), n.size.height.toFloat()))

    fun focus(): Stop {
        val n = ui.onAllNodes(isFocused(), useUnmergedTree = true).fetchSemanticsNodes().lastOrNull()
            ?: return Stop(-1, "aucun focus", Rect(Offset.Zero, Size.Zero), Rect.Zero)
        return Stop(n.id, label(n), box(n), n.boundsInRoot)
    }

    private fun focusables(): List<SemanticsNode> = ui.onAllNodes(
        androidx.compose.ui.test.SemanticsMatcher("focalisable") {
            it.config.getOrNull(SemanticsActions.RequestFocus) != null &&
                it.config.getOrNull(SemanticsProperties.Disabled) == null && it.size.width > 0 && it.size.height > 0
        },
        useUnmergedTree = true,
    ).fetchSemanticsNodes()

    private fun note(s: Stop) {
        reached += s.label
        focusables().forEach { n ->
            val l = label(n)
            val b = box(n)
            if (b.left >= railWidth && b.width < TV_W * 0.9f) seen.getOrPut(l) { "« $l » (${b.left.toInt()},${b.top.toInt()})" }
        }
    }

    private var railWidth = 0f

    fun press(key: Key, times: Int = 1): Stop {
        repeat(times) {
            ui.onRoot().performKeyInput { pressKey(key) }
            settle(360)
        }
        return focus()
    }

    private fun problem(text: String) {
        problems += text
    }

    private fun check(s: Stop, after: String) {
        if (s.lost) problem("focus perdu après $after")
        else if (!s.visible) problem("$s mal visible après $after (visible : ${s.shown.width.toInt()}×${s.shown.height.toInt()})")
    }

    private fun sameLine(a: Stop, b: Stop): Boolean {
        val overlap = minOf(a.box.bottom, b.box.bottom) - maxOf(a.box.top, b.box.top)
        return overlap > 0.3f * minOf(a.box.height, b.box.height)
    }

    private fun Stop.same(o: Stop) = id == o.id && label == o.label

    /** Suit la ligne vers la droite puis revient ; rend le premier élément de la ligne. */
    private fun walkLine(from: Stop): Stop {
        var cur = from
        var steps = 0
        while (steps < 24) {
            val next = press(Key.DirectionRight)
            if (next.same(cur)) break
            check(next, "Droite depuis $cur")
            if (next.lost) return next
            if (!sameLine(cur, next)) {
                problem("Droite quitte la ligne : $cur → $next")
                return press(Key.DirectionLeft)
            }
            trace.append("   → $next\n")
            note(next)
            cur = next
            steps++
        }
        repeat(steps) {
            val prev = press(Key.DirectionLeft)
            check(prev, "Gauche depuis $cur")
            if (!prev.lost && !sameLine(cur, prev)) problem("Gauche quitte la ligne : $cur → $prev")
            cur = prev
        }
        if (steps > 0 && !cur.lost && cur.label != from.label) problem("Droite puis Gauche ×$steps ne revient pas : $from → $cur")
        return cur
    }

    /** Gauche au début d'une ligne : le menu, puis Droite revient au même élément. */
    private fun railRoundTrip(from: Stop) {
        var s = press(Key.DirectionLeft)
        var guard = 0
        while (!s.lost && s.box.left >= railWidth && !s.same(from) && guard++ < 12) s = press(Key.DirectionLeft)
        if (s.box.left >= railWidth && !s.lost) {
            problem("Gauche ne mène pas au menu depuis $from (resté sur $s)")
            return
        }
        settle(400)
        val back = press(Key.DirectionRight)
        settle(400)
        check(back, "retour du menu")
        if (guard == 0 && back.label != from.label) problem("retour du menu ailleurs : $from → $back")
    }

    fun walk(hasRail: Boolean, maxLines: Int = 40) {
        railWidth = if (hasRail) 90f else 0f
        var cur = focus()
        check(cur, "l'arrivée")
        if (cur.lost) cur = press(Key.DirectionDown)
        note(cur)
        val lines = ArrayList<Stop>()
        while (lines.size < maxLines) {
            lines += cur
            trace.append("↓ $cur\n")
            cur = walkLine(cur)
            if (hasRail && lines.size == 2) railRoundTrip(cur)
            cur = focus()
            val next = press(Key.DirectionDown)
            if (next.same(cur)) break
            check(next, "Bas depuis $cur")
            // La page défile : seule une ligne déjà vue prouve qu'on est remonté.
            if (lines.any { it.same(next) }) {
                problem("Bas remonte : $cur → $next")
                break
            }
            if (next.lost) break
            note(next)
            cur = next
        }
        var ups = 0
        while (ups++ < maxLines + 5) {
            val next = press(Key.DirectionUp)
            if (next.same(cur)) break
            check(next, "Haut depuis $cur")
            if (next.lost) break
            trace.append("↑ $next\n")
            note(next)
            cur = next
        }
        if (cur.box.top > lines.first().box.top + 40) problem("Haut ne remonte pas au début : bloqué sur $cur")
        val missed = seen.filterKeys { it !in reached }.values
        if (missed.isNotEmpty()) problem("${missed.size} élément(s) jamais atteint(s) : ${missed.take(12).joinToString()}")
    }

    fun write(dir: File) {
        dir.mkdirs()
        File(dir, "$screen.txt").writeText(problems.joinToString("\n", "DÉFAUTS ${problems.size}\n") { "- $it" } + "\n\n" + trace)
    }

    fun assertClean() {
        write(File(System.getProperty("screens.out") ?: "build/screens", "../tvnav").canonicalFile)
        if (problems.isNotEmpty()) fail("$screen, ${problems.size} défaut(s) à la télécommande :\n" + problems.joinToString("\n") { "- $it" })
    }
}

/** Ouvre [route] en mode TV et la parcourt en entier. [before] prépare l'écran (ouvrir un onglet…). */
@OptIn(ExperimentalTestApi::class)
internal fun tvWalk(
    screen: String,
    route: Route = Route.Home,
    initial: CaptureGraph.Initial = CaptureGraph.Initial.Profile,
    hasRail: Boolean = initial == CaptureGraph.Initial.Profile,
    graph: AppGraph = CaptureGraph(null, initial),
    before: TvWalker.() -> Unit = {},
) = runDesktopComposeUiTest(TV_W, TV_H, testTimeout = 5.minutes) {
    mainClock.autoAdvance = false
    Strings.current = Strings.fr
    setContent {
        CompositionLocalProvider(LocalPlayerEngineFactory provides { FakePlayerEngine() }) {
            // Rien n'est peint : seules la mise en page et le focus comptent ici, et le dessin prenait 95 % du temps.
            Box(Modifier.fillMaxSize().drawWithContent { }) {
                App(Platform.AndroidTv, graph, tvWidth = LsTvWidth.SMALL, initialRoute = route)
            }
        }
    }
    TvWalker(this, screen).apply {
        settle(3000)
        before()
        walk(hasRail)
        assertClean()
    }
}
