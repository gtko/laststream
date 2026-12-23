package app.laststream.ui.screens.player

import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import app.laststream.core.model.PlayRequest
import app.laststream.player.PlayerEngine
import kotlin.math.roundToInt

/** Coin d'aimantation du mini-lecteur flottant (`Corner` dans `apps/web/src/player/mini.ts`). */
enum class MiniCorner(val code: String) {
    TopLeft("tl"),
    TopRight("tr"),
    BottomLeft("bl"),
    BottomRight("br"),
    ;

    companion object {
        fun fromCode(code: String?): MiniCorner = entries.firstOrNull { it.code == code } ?: BottomRight
    }
}

/** Rectangle logique (pixels/dp) pour la géométrie du mini-lecteur. */
data class MiniRect(val left: Float, val top: Float, val width: Float, val height: Float)

/** Disposition calculée du mini-lecteur (vignette flottante 16:9 ou barre mobile pleine largeur). */
data class MiniLayout(val box: MiniRect, val video: MiniRect, val bar: Boolean)

/** Mode de sortie du lecteur quand l'utilisateur revient en arrière. */
enum class MiniExitMode { Minimize, Close }

/**
 * Calculs purs du mini-lecteur flottant (port de `apps/web/src/player/mini.ts`) :
 * largeur adaptative (22 % entre 280 et 480 dp), barre pleine largeur sous 640 dp,
 * aimantation au coin le plus proche et bornage dans la fenêtre.
 */
object MiniPlayerLogic {
    const val MARGIN = 24f
    const val MIN_WIDTH = 280f
    const val MAX_WIDTH = 480f
    const val VW_RATIO = 0.22f
    const val MOBILE_BREAKPOINT = 640f
    const val BAR_HEIGHT = 72f
    const val CORNER_KEY = "laststream.player.miniCorner"

    fun isBarLayout(winWidth: Float): Boolean = winWidth < MOBILE_BREAKPOINT

    fun miniWidth(winWidth: Float): Float = (winWidth * VW_RATIO).roundToInt().toFloat().coerceIn(MIN_WIDTH, MAX_WIDTH)

    fun layout(winWidth: Float, winHeight: Float, corner: MiniCorner = MiniCorner.BottomRight): MiniLayout {
        if (isBarLayout(winWidth)) {
            val top = (winHeight - BAR_HEIGHT).coerceAtLeast(0f)
            val box = MiniRect(0f, top, winWidth.coerceAtLeast(0f), BAR_HEIGHT)
            val vidW = (BAR_HEIGHT * 16f / 9f).roundToInt().toFloat()
            return MiniLayout(box, MiniRect(0f, top, vidW, BAR_HEIGHT), bar = true)
        }
        val w = miniWidth(winWidth)
        val h = (w * 9f / 16f).roundToInt().toFloat()
        val left = if (corner == MiniCorner.TopLeft || corner == MiniCorner.BottomLeft) MARGIN else (winWidth - MARGIN - w).coerceAtLeast(0f)
        val top = if (corner == MiniCorner.TopLeft || corner == MiniCorner.TopRight) MARGIN else (winHeight - MARGIN - h).coerceAtLeast(0f)
        val box = MiniRect(left, top, w, h)
        return MiniLayout(box, box, bar = false)
    }

    fun snapCorner(centerX: Float, centerY: Float, winWidth: Float, winHeight: Float): MiniCorner {
        val left = centerX < winWidth / 2f
        val top = centerY < winHeight / 2f
        return when {
            top && left -> MiniCorner.TopLeft
            top -> MiniCorner.TopRight
            left -> MiniCorner.BottomLeft
            else -> MiniCorner.BottomRight
        }
    }

    fun clampBox(box: MiniRect, winWidth: Float, winHeight: Float): MiniRect = box.copy(
        left = box.left.coerceIn(0f, (winWidth - box.width).coerceAtLeast(0f)),
        top = box.top.coerceIn(0f, (winHeight - box.height).coerceAtLeast(0f)),
    )

    fun exitMode(canMinimize: Boolean, enabled: Boolean, paused: Boolean, ended: Boolean): MiniExitMode =
        if (canMinimize && enabled && !paused && !ended) MiniExitMode.Minimize else MiniExitMode.Close
}

/** Session active réduite en mini-lecteur flottant : même moteur [engine], lecture ininterrompue. */
data class MiniPlayerSession(
    val request: PlayRequest,
    val engine: PlayerEngine,
    val subtitle: String? = null,
)

/**
 * État partagé du mini-lecteur flottant (PiP interne) dans la coque de l'application.
 * Réduire le lecteur transfère la propriété du [PlayerEngine] ici afin que la lecture continue sans coupure
 * pendant la navigation, puis [takeEngine] rend ce même moteur lors de l'agrandissement.
 */
@Stable
class MiniPlayerState(
    initialCorner: MiniCorner = MiniCorner.BottomRight,
    private val onPersistCorner: (MiniCorner) -> Unit = {},
) {
    var active by mutableStateOf<MiniPlayerSession?>(null)
        private set
    var minimized by mutableStateOf(false)
        private set
    var corner by mutableStateOf(initialCorner)
        private set

    fun minimize(request: PlayRequest, engine: PlayerEngine, subtitle: String? = null): Boolean {
        val prev = active
        if (prev != null && prev.engine !== engine) {
            prev.engine.stop()
            prev.engine.release()
        }
        active = MiniPlayerSession(request, engine, subtitle)
        if (minimized) return false
        minimized = true
        return true
    }

    fun expand(): PlayRequest? {
        val cur = active ?: return null
        minimized = false
        return cur.request
    }

    fun takeEngine(request: PlayRequest): PlayerEngine? {
        val cur = active ?: return null
        if (cur.request.title.id != request.title.id || cur.request.season != request.season || cur.request.episode != request.episode) {
            close()
            return null
        }
        active = null
        minimized = false
        return cur.engine
    }

    fun owns(engine: PlayerEngine): Boolean = active?.engine === engine

    fun togglePlay() {
        val eng = active?.engine ?: return
        eng.setPaused(!eng.state.value.paused)
    }

    fun close() {
        val cur = active
        active = null
        minimized = false
        cur?.engine?.stop()
        cur?.engine?.release()
    }

    fun moveToCorner(next: MiniCorner) {
        corner = next
        onPersistCorner(next)
    }
}

val LocalMiniPlayer = staticCompositionLocalOf<MiniPlayerState?> { null }
