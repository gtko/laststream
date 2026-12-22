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
import androidx.compose.runtime.key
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
import androidx.compose.ui.layout.findRootCoordinates
import androidx.compose.ui.layout.positionInRoot
import androidx.compose.ui.relocation.bringIntoView
import androidx.compose.ui.node.CompositionLocalConsumerModifierNode
import androidx.compose.ui.node.LayoutAwareModifierNode
import androidx.compose.ui.node.ModifierNodeElement
import androidx.compose.ui.node.currentValueOf
import androidx.compose.ui.platform.InspectorInfo
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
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

private const val BESIDE = 0.5f

/** Touche maintenue : un pas au plus toutes les 110 ms, comme le web (sinon la liste file sans qu'on puisse viser). */
private const val HOLD_STEP_MS = 90L

internal fun sameLine(a: Rect, b: Rect): Boolean =
    min(a.bottom, b.bottom) - max(a.top, b.top) >= SAME_LINE * min(a.height, b.height)

/** Côte à côte (la moitié de la hauteur en commun) : jamais une cible de Haut ou Bas. */
internal fun beside(a: Rect, b: Rect): Boolean =
    min(a.bottom, b.bottom) - max(a.top, b.top) > BESIDE * min(a.height, b.height)

/** Au-delà de cette part de l'écran, un élément focalisé est un fond, pas un bouton. */
private const val BACKDROP = 0.8f

/** Espace entre l'en-tête d'une rangée et ses cartes, en part de la hauteur de l'écran. */
private const val HEADER_GAP = 0.06f

/** En montant, un en-tête isolé à l'autre bout de l'écran est sauté si une vraie ligne suit à cette distance. */
private const val SKIP_UP = 0.4f

/**
 * Ligne visée par Bas ou Haut (« la ligne la plus proche » du web), même si elle n'est pas sous l'élément choisi : un
 * bouton à l'autre bout de l'écran reste atteignable. Seule exception, l'en-tête d'une rangée (« Tout voir », à droite du
 * titre) : on passe droit aux cartes juste dessous, et on y monte depuis le bout de la rangée. Null si rien n'est affiché dans cette direction.
 */
internal fun nextLine(from: Rect, others: List<Rect>, down: Boolean, screen: Float): Rect? {
    val ahead = others.filter { !beside(from, it) && if (down) it.center.y > from.center.y else it.center.y < from.center.y }
    fun gap(r: Rect) = if (down) r.top - from.bottom else from.top - r.bottom
    val first = ahead.minByOrNull(::gap) ?: return null
    fun aligned(r: Rect) = r.left < from.right && r.right > from.left
    if (ahead.any { beside(first, it) && aligned(it) }) return first
    val atEnd = others.none { sameLine(from, it) && it.left >= from.right }
    if (!down && atEnd) return first
    val reach = if (down) first.bottom + screen * HEADER_GAP else first.top - screen * SKIP_UP
    val beyond = ahead.filter { !beside(first, it) && aligned(it) && if (down) it.top <= reach else it.bottom >= reach }
    return beyond.minByOrNull(::gap) ?: first
}

/**
 * Zone de navigation : le menu, une page, une fenêtre. Les flèches ne sortent jamais d'une zone, sauf Gauche vers le menu
 * et Droite pour en revenir ; [last] est l'élément à retrouver en revenant dans la zone.
 *
 * Une page à colonnes (rubriques et contenu des Réglages, clavier et résultats de la Recherche) a une zone par colonne :
 * [parent] est la page, [left] et [right] les colonnes voisines ([NavColumn]).
 */
class NavZone(val name: String, val rail: Boolean = false, val parent: NavZone? = null) {
    internal var left: NavZone? = null
    internal var right: NavZone? = null

    internal fun add(leaf: NavLeafNode) {
        leaves += leaf
        parent?.add(leaf)
    }

    internal fun remove(leaf: NavLeafNode) {
        leaves -= leaf
        parent?.remove(leaf)
    }

    internal fun note(leaf: NavLeafNode) {
        last = leaf
        parent?.note(leaf)
    }

    /** Colonne posée tout à gauche de la page : le menu est à sa gauche. */
    internal fun leadsTo(page: NavZone?): Boolean = this === page || (left == null && parent?.leadsTo(page) == true)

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

/** Colonnes voisines d'une page : une zone par colonne, reliées par Gauche et Droite. */
class NavColumns internal constructor(internal val zones: List<NavZone>)

/** Colonnes de la page courante, de gauche à droite. Une clé de [keys] qui change oublie la place dans sa colonne. */
@Composable
fun rememberNavColumns(vararg keys: Any?): NavColumns {
    val page = LocalNavZone.current
    val zones = keys.mapIndexed { i, k -> key(i) { remember(page, k) { NavZone("colonne ${i + 1}", parent = page) } } }
    zones.forEachIndexed { i, z ->
        z.left = zones.getOrNull(i - 1)
        z.right = zones.getOrNull(i + 1)
    }
    return remember(zones) { NavColumns(zones) }
}

/** Contenu de la colonne [index] de [columns]. */
@Composable
fun NavColumn(columns: NavColumns, index: Int, content: @Composable () -> Unit) {
    CompositionLocalProvider(LocalNavZone provides columns.zones[index], content = content)
}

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
    private var target: Rect? = null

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
        val horizontal = dir == FocusDirection.Left || dir == FocusDirection.Right
        if (horizontal) return sameLine(at, leaf.rect())
        val line = target
        return !beside(at, leaf.rect()) && (line == null || beside(line, leaf.rect()))
    }

    /** Déplace le focus d'un cran ; faux si rien dans cette direction. */
    fun go(manager: FocusManager, dir: FocusDirection): Boolean {
        val cur = current?.takeIf { it.usable }
        if (cur == null) {
            return top?.focus() == true || manager.moveFocus(dir)
        }
        val zone = cur.zone
        // Élément sorti de l'écran (texte lu plus bas) : la première flèche le ramène.
        if (cur.isOffScreen()) {
            cur.show()
            return true
        }
        if (zone.rail && dir == FocusDirection.Right) return page?.focus() ?: false
        val at = cur.rect()
        // Le fond du lecteur prend tout l'écran : aucune ligne à comparer, Compose choisit seul.
        val backdrop = at.height > cur.screenHeight() * BACKDROP
        from = at.takeUnless { backdrop }
        target = when {
            !backdrop && (dir == FocusDirection.Down || dir == FocusDirection.Up) -> {
                val others = zone.leaves.filter { it !== cur && it.usable }.map { it.rect() }
                nextLine(at, others, down = dir == FocusDirection.Down, screen = cur.screenHeight())
            }
            else -> null
        }
        fromZone = zone
        move = dir
        val moved = try {
            manager.moveFocus(dir) || (target != null && run { target = null; manager.moveFocus(dir) })
        } finally {
            move = null
        }
        if (moved && current !== cur) return true
        if (dir == FocusDirection.Down) cur.showBelow()
        return when (dir) {
            FocusDirection.Left -> zone.left?.focus() ?: (zone.leadsTo(page) && rail?.focus() == true)
            FocusDirection.Right -> zone.right?.focus() ?: false
            else -> false
        }
    }
}

val LocalDpadNav = staticCompositionLocalOf { DpadNav() }

/**
 * Élément choisissable à la télécommande : à poser juste avant `clickable` ou `focusable` (déjà fait par [lsClickable] et
 * [FocusableCard]). [enabled] faux : élément grisé, jamais une étape des flèches.
 */
fun Modifier.navLeaf(enabled: Boolean = true): Modifier = this then NavLeafElement(enabled)

private data class NavLeafElement(val enabled: Boolean) : ModifierNodeElement<NavLeafNode>() {
    override fun create() = NavLeafNode(enabled)
    override fun update(node: NavLeafNode) {
        node.enabled = enabled
    }
    override fun InspectorInfo.inspectableProperties() {
        name = "navLeaf"
    }
}

internal class NavLeafNode(var enabled: Boolean) : Modifier.Node(), FocusRequesterModifierNode, FocusEventModifierNode, FocusPropertiesModifierNode,
    LayoutAwareModifierNode, CompositionLocalConsumerModifierNode {
    private var coordinates: LayoutCoordinates? = null
    lateinit var zone: NavZone
        private set
    private lateinit var nav: DpadNav

    /** Dernière place à l'écran : sert à retrouver l'élément le plus proche si celui-ci disparaît. */
    var lastRect: Rect? = null
        private set

    val usable: Boolean get() = isAttached && enabled && coordinates?.isAttached == true && (coordinates?.size?.width ?: 0) > 0

    override fun onAttach() {
        zone = currentValueOf(LocalNavZone)
        nav = currentValueOf(LocalDpadNav)
        zone.add(this)
        if (!nav.hasFocus) nav.signal()
    }

    override fun onDetach() {
        zone.remove(this)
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

    fun screenHeight(): Float = coordinates?.takeIf { it.isAttached }?.findRootCoordinates()?.size?.height?.toFloat() ?: 0f

    fun isOffScreen(): Boolean {
        val r = rect()
        val h = screenHeight()
        return h > 0f && (r.bottom <= 0f || r.top >= h)
    }

    fun show() {
        coroutineScope.launch { bringIntoView() }
    }

    /** Rien à choisir plus bas : la page défile d'une demi-hauteur d'écran pour lire la suite. */
    fun showBelow() {
        val h = screenHeight()
        if (h <= 0f) return
        val top = h - rect().top
        coroutineScope.launch { bringIntoView { Rect(0f, top, 1f, top + h / 2f) } }
    }

    fun take(): Boolean = runCatching { requestFocus() }.getOrDefault(false)

    override fun onFocusEvent(focusState: FocusState) {
        if (focusState.isFocused) {
            nav.current = this
            zone.note(this)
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

/**
 * Panneau ou bulle posé par-dessus la page dans la même fenêtre : tant que [active], les flèches y restent. Fermé, le
 * focus revient à l'élément qui l'a ouvert, sans attendre la fin de l'animation de sortie.
 */
@Composable
fun OverlayNav(name: String, active: Boolean = true, content: @Composable () -> Unit) {
    val nav = LocalDpadNav.current
    val input = LocalInputMode.current
    val zone = remember(name) { NavZone(name) }
    if (active) {
        DisposableEffect(nav, zone) {
            nav.open(zone)
            onDispose {
                nav.close(zone)
                if (input.isRemote && nav.current?.zone === zone) nav.top?.focus()
            }
        }
        LaunchedEffect(nav, zone) {
            repeat(10) {
                if (!input.isRemote || nav.current?.zone === zone || zone.focus()) return@LaunchedEffect
                delay(32)
            }
        }
    }
    CompositionLocalProvider(LocalNavZone provides zone, content = content)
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
