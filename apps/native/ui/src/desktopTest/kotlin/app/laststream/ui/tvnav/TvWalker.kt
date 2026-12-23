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
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.isFocused
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performKeyInput
import androidx.compose.ui.test.pressKey
import androidx.compose.ui.test.runDesktopComposeUiTest
import app.laststream.core.Platform
import app.laststream.core.i18n.Strings
import app.laststream.core.repo.AppGraph
import app.laststream.player.PlayerEngine
import app.laststream.ui.App
import app.laststream.ui.design.LsTvWidth
import app.laststream.ui.nav.Route
import app.laststream.ui.screens.FakePlayerEngine
import app.laststream.ui.screens.player.LocalPlayerEngineFactory
import app.laststream.ui.shell.CaptureGraph
import java.io.File
import kotlin.math.abs
import kotlin.math.min
import kotlin.test.fail
import kotlin.time.Duration.Companion.minutes

internal const val TV_W = 1280
internal const val TV_H = 720


/** Plus longue ligne suivie, puis pas de l'horloge virtuelle : assez long pour un parcours rapide, assez court pour laisser vivre les animations. */
private const val MAX_STEPS = 45

/** Plus petit côté lisible d'un bouton du lecteur, en pixels. */
private const val MIN_BUTTON = 36f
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

    private fun label(n: SemanticsNode) = texts(n).filter { it.isNotBlank() }.distinct().take(4).sorted().joinToString(" | ").take(60).ifEmpty { "sans texte #${n.id}" }

    private fun box(n: SemanticsNode) = Rect(n.positionInRoot, Size(n.size.width.toFloat(), n.size.height.toFloat()))

    fun focus(): Stop {
        val n = ui.onAllNodes(isFocused(), useUnmergedTree = true).fetchSemanticsNodes().lastOrNull()
            ?: return Stop(-1, "aucun focus", Rect(Offset.Zero, Size.Zero), Rect.Zero)
        return Stop(n.id, label(n), box(n), n.boundsInRoot)
    }

    private fun focusables(): List<SemanticsNode> = ui.onAllNodes(
        SemanticsMatcher("focalisable") {
            it.config.getOrNull(SemanticsActions.RequestFocus) != null &&
                it.config.getOrNull(SemanticsProperties.Disabled) == null && it.config.getOrNull(SemanticsProperties.IsEditable) != false && it.size.width > 0 && it.size.height > 0
        },
        useUnmergedTree = true,
    ).fetchSemanticsNodes()

    private fun note(s: Stop) {
        reached += s.label
        focusables().forEach { n ->
            val l = label(n)
            val b = box(n)
            if (b.left >= railWidth && b.left < lineEnd && b.width < TV_W * 0.9f) seen.getOrPut(l) { "« $l » (${b.left.toInt()},${b.top.toInt()})" }
        }
    }

    private var railWidth = 0f
    private var lineEnd = TV_W.toFloat()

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

    /** Suit la ligne dans un sens jusqu'au bout ; rend le nombre de pas et le dernier élément. */
    private fun follow(from: Stop, key: Key, name: String): Pair<Int, Stop> {
        // Réglage « ◀ valeur ▶ » : Gauche et Droite changent la valeur, pas l'élément choisi.
        if ("◀" in from.label) return 0 to from
        var cur = from
        var steps = 0
        while (steps < MAX_STEPS) {
            val next = press(key)
            if (next.same(cur)) break
            check(next, "$name depuis $cur")
            if (next.lost) break
            if (key == Key.DirectionLeft && next.box.left < railWidth) {
                railBack(cur)
                break
            }
            if (next.box.left >= lineEnd) {
                // La colonne voisine rend son dernier élément, parfois au milieu d'une ligne : Gauche en ramène, cran par cran.
                var back = press(Key.DirectionLeft)
                for (i in 0 until MAX_STEPS) {
                    if (back.lost || back.box.left < lineEnd) break
                    back = press(Key.DirectionLeft)
                }
                if (back.label != cur.label) problem("retour dans la colonne ailleurs : $cur → $back")
                break
            }
            if (!sameLine(cur, next)) {
                problem("$name quitte la ligne : $cur → $next")
                break
            }
            note(next)
            cur = next
            steps++
        }
        return steps to cur
    }

    /** Parcourt toute la ligne : jusqu'au bout à droite, au début à gauche, puis retour à l'élément d'arrivée. */
    private fun walkLine(from: Stop) {
        val (right, end) = follow(from, Key.DirectionRight, "Droite")
        if (right > 0) peekAbove(end)
        repeat(right) { press(Key.DirectionLeft) }
        val back = focus()
        if (right > 0 && !back.lost && back.label != from.label) problem("Droite puis Gauche ×$right ne revient pas : $from → $back")
        val (left, start) = follow(back, Key.DirectionLeft, "Gauche")
        trace.append("↓ $from  (+$right à droite, $left à gauche, début $start)\n")
        repeat(left) { press(Key.DirectionRight) }
    }

    /** Bouton d'en-tête à droite d'un titre de rangée (« Tous les amis ») : au bout de la rangée, il est juste au-dessus. */
    private fun peekAbove(end: Stop) {
        val up = press(Key.DirectionUp)
        if (up.same(end)) return
        check(up, "Haut depuis $end")
        note(up)
        repeat(2) { note(press(Key.DirectionRight)) }
        jump(end)
    }

    /** Remet le focus sur un élément déjà vu, pour continuer le parcours là où il en était. */
    private fun jump(to: Stop) {
        repeat(3) {
            val node = focusables().filter { label(it) == to.label }.minByOrNull { if (it.id == to.id) -1f else abs(box(it).left - to.box.left) + abs(box(it).top - to.box.top) }
            if (node != null) ui.runOnUiThread { node.config[SemanticsActions.RequestFocus].action?.invoke() }
            settle(360)
            if (focus().label == to.label) return
            press(Key.DirectionDown)
        }
    }

    /** Dans le menu après Gauche : Droite revient à l'élément quitté. */
    private fun railBack(from: Stop) {
        settle(240)
        val back = press(Key.DirectionRight)
        settle(240)
        check(back, "retour du menu")
        if (back.label != from.label) problem("retour du menu ailleurs : $from → $back")
    }

    /** Contenu sous le dernier élément : la page doit pouvoir défiler jusqu'au bout. */
    private fun checkBottom() {
        repeat(12) { press(Key.DirectionDown) }
        ui.onAllNodes(SemanticsMatcher("défilement vertical") { it.config.getOrNull(SemanticsProperties.VerticalScrollAxisRange) != null }, useUnmergedTree = true)
            .fetchSemanticsNodes()
            .filter { box(it).left >= railWidth && box(it).left < lineEnd && it.size.height > TV_H / 2 }
            .forEach {
                val r = it.config[SemanticsProperties.VerticalScrollAxisRange]
                // Liste paresseuse : « 100 » veut seulement dire qu'il reste un peu de marge en bas.
                if (r.maxValue() - r.value() > 100f) problem("bas de page jamais affiché (reste ${(r.maxValue() - r.value()).toInt()})")
            }
    }

    /** [left] : bord gauche de la zone parcourue (le menu, ou la colonne des rubriques, est à sa gauche). */
    fun walk(left: Float, columnRight: Float = TV_W.toFloat(), maxLines: Int = 60) {
        railWidth = left
        lineEnd = columnRight
        var cur = focus()
        check(cur, "l'arrivée")
        // Page sans aucun élément focalisable (texte seul) : rien à choisir, il suffit de pouvoir la lire en entier.
        if (cur.lost && focusables().none { box(it).left >= left }) {
            problems.clear()
            checkBottom()
            return
        }
        if (cur.lost) cur = press(Key.DirectionDown)
        note(cur)
        val lines = ArrayList<Stop>()
        while (lines.size < maxLines) {
            lines += cur
            walkLine(cur)
            cur = focus()
            val next = press(Key.DirectionDown)
            if (next.same(cur)) break
            check(next, "Bas depuis $cur")
            // La page défile : seule une ligne déjà vue prouve qu'on est remonté.
            if (lines.count { it.same(next) } > 5) {
                problem("Bas remonte : $cur → $next")
                break
            }
            if (next.lost) break
            note(next)
            cur = next
        }
        checkBottom()
        cur = focus()
        var ups = 0
        while (ups++ < maxLines + 5) {
            val next = press(Key.DirectionUp)
            if (next.same(cur)) break
            check(next, "Haut depuis $cur")
            if (next.lost) break
            trace.append("↑ $next\n")
            if (lines.none { it.label == next.label }) {
                lines += next
                note(next)
                walkLine(next)
            }
            cur = next
        }
        if (cur.box.top > lines.first().box.top + 40) problem("Haut ne remonte pas au début : bloqué sur $cur")
        // Très longue page (toutes les collections) : seul son début est parcouru.
        if (lines.size >= maxLines) return
        val missed = seen.filterKeys { it !in reached }.values
        if (missed.isNotEmpty()) problem("${missed.size} élément(s) jamais atteint(s) : ${missed.take(12).joinToString()}")
    }

    /**
     * Lecteur : une flèche montre les commandes, Lecture est choisie ; chaque bouton des barres du bas et du haut
     * s'atteint par Droite ; OK ouvre son panneau, dont toutes les lignes s'atteignent sans en sortir ; Retour le ferme et
     * rend le bouton qui l'a ouvert.
     */
    fun walkPlayer() {
        press(Key.DirectionDown)
        check(focus(), "l'affichage des commandes")
        val bottom = bar()
        press(Key.DirectionUp, 2)
        val top = bar()
        if (top.first().box.top >= bottom.first().box.top) problem("la barre du haut n'est pas atteinte : ${top.first()}")
        for (b in bottom + top) openAndLeave(b, bottom + top)
    }

    /** Boutons de la ligne choisie, de gauche à droite. */
    private fun bar(): List<Stop> {
        repeat(20) { press(Key.DirectionLeft) }
        var cur = focus()
        val buttons = ArrayList<Stop>()
        while (buttons.size < 30) {
            buttons += cur
            trace.append("bouton $cur\n")
            if (min(cur.box.width, cur.box.height) < MIN_BUTTON) problem("$cur trop petit pour être lu")
            val next = press(Key.DirectionRight)
            check(next, "Droite depuis $cur")
            if (next.same(cur) || next.lost) break
            if (!sameLine(cur, next)) problem("Droite quitte la barre : $cur → $next")
            cur = next
        }
        return buttons
    }

    private fun openAndLeave(b: Stop, bars: List<Stop>) {
        jump(b)
        if (focus().label != b.label) {
            problem("impossible de revenir sur $b (sur ${focus()})")
            return
        }
        if (skipOk(b)) return
        press(Key.Enter)
        settle(600)
        if (focus().label == b.label) {
            trace.append("sans panneau : $b\n")
            return
        }
        check(focus(), "OK sur $b")
        trace.append("panneau de $b : ${focus()}\n")
        for (key in listOf(Key.DirectionDown, Key.DirectionUp)) {
            var at = focus()
            var n = 0
            while (n++ < 40) {
                val next = press(key)
                if (next.same(at) || next.lost) break
                if (bars.any { it.same(next) } || next.box.width > TV_W * 0.8f) {
                    problem("le panneau de $b laisse sortir : $at → $next")
                    break
                }
                check(next, "flèche dans le panneau de $b")
                trace.append("   ${if (key == Key.DirectionDown) "↓" else "↑"} $next\n")
                at = next
            }
        }
        press(Key.Escape)
        settle(600)
        val back = focus()
        check(back, "Retour depuis le panneau de $b")
        if (back.label != b.label) problem("Retour depuis le panneau de $b rend $back")
    }

    /** Boutons qui quittent la page ou l'épisode : vérifiés ailleurs. */
    private fun skipOk(b: Stop) = listOf("Quitter", "Retour", "Lecture", "Pause", "Réduire", "suivant").any { b.label.contains(it, ignoreCase = true) }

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
    left: Float = if (initial == CaptureGraph.Initial.Profile) 90f else 0f,
    columnRight: Float = TV_W.toFloat(),
    graph: AppGraph = CaptureGraph(null, initial),
    before: TvWalker.() -> Unit = {},
    engine: () -> PlayerEngine = { FakePlayerEngine() },
    steps: TvWalker.() -> Unit = { walk(left, columnRight) },
) = runDesktopComposeUiTest(TV_W, TV_H, testTimeout = 5.minutes) {
    mainClock.autoAdvance = false
    Strings.current = Strings.fr
    setContent {
        CompositionLocalProvider(LocalPlayerEngineFactory provides engine) {
            // Rien n'est peint : seules la mise en page et le focus comptent ici, et le dessin prenait 95 % du temps.
            Box(Modifier.fillMaxSize().drawWithContent { }) {
                App(Platform.AndroidTv, graph, tvWidth = LsTvWidth.SMALL, initialRoute = route)
            }
        }
    }
    TvWalker(this, screen).apply {
        settle(3000)
        before()
        steps()
        assertClean()
    }
}
