package app.laststream.ui.design

import androidx.compose.ui.focus.focusProperties
import androidx.compose.foundation.focusGroup
import androidx.compose.foundation.gestures.BringIntoViewSpec
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.layout.Box
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusDirection
import androidx.compose.ui.focus.FocusEventModifierNode
import androidx.compose.ui.focus.FocusManager
import androidx.compose.ui.focus.FocusProperties
import androidx.compose.ui.focus.FocusPropertiesModifierNode
import androidx.compose.ui.focus.FocusRequesterModifierNode
import androidx.compose.ui.focus.FocusState
import androidx.compose.ui.focus.requestFocus
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.layout.LayoutCoordinates
import androidx.compose.ui.layout.positionInRoot
import androidx.compose.ui.node.CompositionLocalConsumerModifierNode
import androidx.compose.ui.node.LayoutAwareModifierNode
import androidx.compose.ui.node.ModifierNodeElement
import androidx.compose.ui.node.currentValueOf
import androidx.compose.ui.platform.InspectorInfo
import kotlinx.coroutines.delay
import kotlinx.coroutines.channels.BufferOverflow
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlin.math.abs
import kotlin.math.max
import kotlin.math.min
import kotlin.time.TimeMark
import kotlin.time.TimeSource

/** Part de hauteur commune (de la plus petite des deux) pour que deux éléments soient sur la même ligne. */
private const val SAME_LINE = 0.3f

/** Touche maintenue : un pas au plus toutes les 110 ms, comme le web (sinon la liste file sans qu'on puisse viser). */
private const val HOLD_STEP_MS = 90L

internal fun sameLine(a: Rect, b: Rect): Boolean =
    min(a.bottom, b.bottom) - max(a.top, b.top) >= SAME_LINE * min(a.height, b.height)

/**
 * Zone de navigation : le menu, une page, une fenêtre. Les flèches ne sortent jamais d'une zone, sauf Gauche vers le menu
 * et Droite pour en revenir ; [last] est l'élément à retrouver en revenant dans la zone.
 */
class NavZone(val name: String, val rail: Boolean = false) {
    internal var last: NavLeafNode? = null
    internal val leaves = LinkedHashSet<NavLeafNode>()

    /** Rend le focus au dernier élément choisi, sinon au plus proche de sa place, sinon au premier de la zone. */
    fun focus(): Boolean {
        val l = last
        if (l != null && l.usable) return l.take()
        val at = l?.lastRect
        val usable = leaves.filter { it.usable }
        val order = if (at != null) usable.sortedBy { distance(it.rect(), at) } else usable.sortedWith(compareBy({ it.rect().top }, { it.rect().left }))
        return order.any { it.take() }
    }

    private fun distance(a: Rect, b: Rect): Float = abs(a.center.y - b.center.y) * 2f + abs(a.center.x - b.center.x)
}

val LocalNavZone = staticCompositionLocalOf { NavZone("app") }

/** Rangée horizontale : retrouve sa carte quand on y revient par le haut ou le bas. */
class NavRow {
    internal var last: NavLeafNode? = null

    /** Rend le focus à la dernière carte choisie de la rangée ; faux si elle n'est plus là. */
    internal fun focus(): Boolean = last?.takeIf { it.usable }?.take() ?: false
}

val LocalNavRow = staticCompositionLocalOf<NavRow?> { null }

/** Rangée qui retrouve sa dernière carte quand on y entre par le haut ou le bas. */
fun Modifier.navRow(row: NavRow): Modifier = focusProperties {
    onEnter = {
        val vertical = requestedFocusDirection == FocusDirection.Up || requestedFocusDirection == FocusDirection.Down
        if (vertical && row.focus()) cancelFocusChange()
    }
}.focusGroup()

/**
 * Navigation aux flèches de toute l'app (remote/spatial.ts du web). Compose choisit l'élément le plus proche ; ce filtre
 * lui retire ceux qu'une télécommande ne doit pas atteindre : une autre ligne pour Gauche et Droite, une autre zone (menu,
 * page derrière une fenêtre) pour toutes les directions.
 */
class DpadNav {
    internal var current: NavLeafNode? = null
    internal var move: FocusDirection? = null
    private var from: Rect? = null
    private var fromZone: NavZone? = null

    private val overlays = ArrayList<NavZone>()

    /** Réveille le filet de la coque : focus perdu, ou premiers éléments d'une page restée sans focus. */
    val wake: SharedFlow<Unit> get() = signals
    private val signals = MutableSharedFlow<Unit>(extraBufferCapacity = 1, onBufferOverflow = BufferOverflow.DROP_OLDEST)

    internal fun signal() {
        signals.tryEmit(Unit)
    }

    /** Zone active : la fenêtre du dessus, sinon la page. */
    val top: NavZone? get() = overlays.lastOrNull() ?: page

    /** Fenêtre posée par-dessus la page : les flèches y restent, puis le focus revient où il était. */
    fun open(zone: NavZone) {
        overlays += zone
    }

    fun close(zone: NavZone) {
        overlays -= zone
        signal()
    }

    /** Vrai si un élément de l'écran a le focus. */
    val hasFocus: Boolean get() = current != null

    /** Menu latéral présent : Gauche au début d'une ligne y mène. */
    var rail: NavZone? = null

    /** Page affichée : Droite depuis le menu y revient. */
    var page: NavZone? = null

    /** Le candidat peut-il recevoir le focus pour le déplacement en cours ? Toujours vrai hors d'un déplacement. */
    internal fun accepts(leaf: NavLeafNode): Boolean {
        val dir = move ?: return true
        val zone = fromZone ?: return true
        if (leaf.zone !== zone) return false
        val at = from ?: return true
        return (dir != FocusDirection.Left && dir != FocusDirection.Right) || sameLine(at, leaf.rect())
    }

    /** Déplace le focus d'un cran ; faux si rien dans cette direction. */
    fun go(manager: FocusManager, dir: FocusDirection): Boolean {
        val cur = current?.takeIf { it.usable }
        if (cur == null) {
            return top?.focus() == true || manager.moveFocus(dir)
        }
        val zone = cur.zone
        if (zone.rail && dir == FocusDirection.Right) return page?.focus() ?: false
        from = cur.rect()
        fromZone = zone
        move = dir
        val moved = try {
            manager.moveFocus(dir)
        } finally {
            move = null
        }
        if (moved && current !== cur) return true
        return dir == FocusDirection.Left && zone === page && rail?.focus() == true
    }
}

val LocalDpadNav = staticCompositionLocalOf { DpadNav() }

/**
 * Élément choisissable à la télécommande : à poser juste avant `clickable` ou `focusable` (déjà fait par [lsClickable] et
 * [FocusableCard]).
 */
fun Modifier.navLeaf(): Modifier = this then NavLeafElement

private data object NavLeafElement : ModifierNodeElement<NavLeafNode>() {
    override fun create() = NavLeafNode()
    override fun update(node: NavLeafNode) = Unit
    override fun InspectorInfo.inspectableProperties() {
        name = "navLeaf"
    }
}

internal class NavLeafNode : Modifier.Node(), FocusRequesterModifierNode, FocusEventModifierNode, FocusPropertiesModifierNode,
    LayoutAwareModifierNode, CompositionLocalConsumerModifierNode {
    private var coordinates: LayoutCoordinates? = null
    lateinit var zone: NavZone
        private set
    private lateinit var nav: DpadNav

    /** Dernière place à l'écran : sert à retrouver l'élément le plus proche si celui-ci disparaît. */
    var lastRect: Rect? = null
        private set

    val usable: Boolean get() = isAttached && coordinates?.isAttached == true && (coordinates?.size?.width ?: 0) > 0

    override fun onAttach() {
        zone = currentValueOf(LocalNavZone)
        nav = currentValueOf(LocalDpadNav)
        zone.leaves += this
        if (!nav.hasFocus) nav.signal()
    }

    override fun onDetach() {
        zone.leaves -= this
        release()
        coordinates = null
    }

    override fun onPlaced(coordinates: LayoutCoordinates) {
        this.coordinates = coordinates
    }

    fun rect(): Rect {
        val c = coordinates?.takeIf { it.isAttached } ?: return lastRect ?: Rect.Zero
        return Rect(c.positionInRoot(), Size(c.size.width.toFloat(), c.size.height.toFloat()))
    }

    fun take(): Boolean = runCatching { requestFocus() }.getOrDefault(false)

    override fun onFocusEvent(focusState: FocusState) {
        if (focusState.isFocused) {
            nav.current = this
            zone.last = this
            lastRect = rect()
            currentValueOf(LocalNavRow)?.last = this
        } else release()
    }

    private fun release() {
        if (nav.current !== this) return
        nav.current = null
        nav.signal()
    }

    override fun applyFocusProperties(focusProperties: FocusProperties) {
        if (nav.move != null && !nav.accepts(this)) focusProperties.canFocus = false
    }
}

/** Limite la répétition d'une flèche maintenue à un pas par [HOLD_STEP_MS]. */
internal class HoldLimiter {
    private var held: Any? = null
    private var since: TimeMark? = null

    /** Vrai si l'appui doit déplacer le focus ; faux pour une répétition trop rapide. */
    fun accept(key: Any): Boolean {
        val mark = since
        if (held == key && mark != null && mark.elapsedNow().inWholeMilliseconds < HOLD_STEP_MS) return false
        held = key
        since = TimeSource.Monotonic.markNow()
        return true
    }

    fun release() {
        held = null
    }
}

/**
 * Contenu d'un menu surgissant (`Popup`) : il a sa propre racine, donc ses propres flèches. Il devient la zone active
 * tant qu'il est ouvert et prend le focus à la télécommande.
 */
@Composable
fun PopupNav(content: @Composable () -> Unit) {
    val nav = LocalDpadNav.current
    val input = LocalInputMode.current
    val zone = remember { NavZone("menu surgissant") }
    DisposableEffect(zone) {
        nav.open(zone)
        onDispose { nav.close(zone) }
    }
    CompositionLocalProvider(LocalNavZone provides zone) {
        Box(Modifier.dpadFocusNavigation(nav, LocalFocusManager.current)) { content() }
    }
    LaunchedEffect(zone) {
        repeat(10) {
            if (!input.isRemote || zone.focus()) return@LaunchedEffect
            delay(32)
        }
    }
}

/** Bande de l'écran où un élément choisi est à l'aise ; au-delà, la page le ramène au milieu (« centrage doux » du web). */
private const val COMFORT_START = 0.12f
private const val COMFORT_END = 0.86f

/** Défilement en TV : l'élément choisi revient au milieu de l'écran dès qu'il approche d'un bord. */
@OptIn(ExperimentalFoundationApi::class)
internal val TvBringIntoView = object : BringIntoViewSpec {
    override fun calculateScrollDistance(offset: Float, size: Float, containerSize: Float): Float = when {
        size >= containerSize * (COMFORT_END - COMFORT_START) -> if (offset in 0f..containerSize * COMFORT_START) 0f else offset - containerSize * COMFORT_START / 2f
        offset >= containerSize * COMFORT_START && offset + size <= containerSize * COMFORT_END -> 0f
        else -> offset - (containerSize - size) / 2f
    }
}
