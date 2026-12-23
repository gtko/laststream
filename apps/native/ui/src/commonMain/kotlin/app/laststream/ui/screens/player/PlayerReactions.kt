package app.laststream.ui.screens.player

import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.laststream.ui.design.Ls
import app.laststream.ui.design.LsText
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlin.math.roundToInt

/** Emoji flottant au-dessus de la vidéo (`reactionFx.ts`, LAST-1614). */
@Immutable
data class FloatingReaction(
    val id: Long,
    val emoji: String,
    val author: String,
    val xFraction: Float,
)

/** Bulle brève de note texte franchie à la lecture (`noteFlashEl` dans `notesView.ts`). */
@Immutable
data class NoteFlash(
    val id: Long,
    val author: String,
    val colorHex: String,
    val body: String,
)

/** Règles pures de la file de réactions flottantes (testées sans UI). */
object ReactionQueueLogic {
    const val MAX_VISIBLE = 4
    const val MAX_PENDING = 20
    const val GAP_MS = 260L
    const val LIFE_MS = 4_200L
    const val FLASH_LIFE_MS = 4_000L
    const val MAX_FLASHES = 3

    /** Répartit harmonieusement les emojis entre 12 % et 84 % de la largeur sans regroupement. */
    fun xFractionFor(seq: Long): Float {
        val slots = floatArrayOf(0.76f, 0.24f, 0.62f, 0.38f, 0.82f, 0.16f, 0.50f, 0.70f, 0.30f)
        val idx = ((seq % slots.size) + slots.size).toInt() % slots.size
        return slots[idx]
    }

    /** Coupe la file d'attente aux [MAX_PENDING] plus récents (une rafale ne bloque jamais). */
    fun <T> trimPending(pending: List<T>, max: Int = MAX_PENDING): List<T> =
        if (pending.size <= max) pending else pending.takeLast(max)

    /** Courbe d'opacité et d'échelle de l'animation ascendante (`@keyframes lp-rx-rise`). */
    fun frameTransform(progress: Float): Triple<Float, Float, Float> {
        val t = progress.coerceIn(0f, 1f)
        val alpha = when {
            t < 0.10f -> t / 0.10f
            t > 0.70f -> (1f - t) / 0.30f
            else -> 1f
        }
        val scale = when {
            t < 0.10f -> 0.4f + (t / 0.10f) * 0.75f
            t < 0.18f -> 1.15f - ((t - 0.10f) / 0.08f) * 0.15f
            else -> 1f
        }
        return Triple(alpha.coerceIn(0f, 1f), scale, t)
    }
}

/** Contrôleur de la file d'emojis flottants et des bulles de notes texte. */
@Stable
internal class ReactionController(private val scope: CoroutineScope) {
    var reactions by mutableStateOf<List<FloatingReaction>>(emptyList()); private set
    var flashes by mutableStateOf<List<NoteFlash>>(emptyList()); private set

    private val pending = ArrayDeque<Pair<String, String>>()
    private var gapJob: Job? = null
    private var seq = 0L

    fun pushEmoji(emoji: String, author: String) {
        if (emoji.isBlank()) return
        pending.addLast(emoji to author)
        while (pending.size > ReactionQueueLogic.MAX_PENDING) pending.removeFirst()
        pump()
    }

    fun pushTextFlash(author: String, colorHex: String, body: String) {
        if (body.isBlank()) return
        val item = NoteFlash(++seq, author, colorHex, body)
        flashes = (flashes + item).takeLast(ReactionQueueLogic.MAX_FLASHES)
        scope.launch {
            delay(ReactionQueueLogic.FLASH_LIFE_MS)
            flashes = flashes.filterNot { it.id == item.id }
        }
    }

    fun clear() {
        pending.clear()
        gapJob?.cancel()
        gapJob = null
        reactions = emptyList()
        flashes = emptyList()
    }

    private fun pump() {
        if (gapJob?.isActive == true || reactions.size >= ReactionQueueLogic.MAX_VISIBLE) return
        val next = pending.removeFirstOrNull() ?: return
        val id = ++seq
        val item = FloatingReaction(id, next.first, next.second, ReactionQueueLogic.xFractionFor(id))
        reactions = reactions + item
        scope.launch {
            delay(ReactionQueueLogic.LIFE_MS)
            reactions = reactions.filterNot { it.id == id }
            pump()
        }
        gapJob = scope.launch {
            delay(ReactionQueueLogic.GAP_MS)
            gapJob = null
            pump()
        }
    }
}

/** Couche des emojis flottants ascendants et des bulles de notes texte au-dessus de la vidéo. */
@Composable
internal fun BoxScope.FloatingReactionsLayer(
    reactions: List<FloatingReaction>,
    flashes: List<NoteFlash>,
) {
    val reduced = Ls.perf.reducedMotion
    BoxWithConstraints(Modifier.fillMaxSize()) {
        val wPx = constraints.maxWidth.toFloat()
        val hPx = constraints.maxHeight.toFloat()
        reactions.forEach { item ->
            key(item.id) {
                RisingEmojiItem(item, wPx, hPx, reduced)
            }
        }
    }
    if (flashes.isNotEmpty()) {
        Column(
            Modifier
                .align(Alignment.BottomStart)
                .padding(start = 48.dp, bottom = 148.dp)
                .widthIn(max = 420.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            flashes.forEach { flash ->
                key(flash.id) {
                    NoteFlashBubble(flash)
                }
            }
        }
    }
}

@Composable
private fun RisingEmojiItem(item: FloatingReaction, widthPx: Float, heightPx: Float, reduced: Boolean) {
    val progress = remember(item.id) { Animatable(0f) }
    LaunchedEffect(item.id) {
        progress.animateTo(1f, tween(ReactionQueueLogic.LIFE_MS.toInt(), easing = LinearEasing))
    }
    val (alpha, scale, t) = ReactionQueueLogic.frameTransform(progress.value)
    val risePx = if (reduced) 0f else -heightPx * 0.38f * t
    val baseY = (heightPx * 0.72f + risePx).roundToInt()
    val baseX = (widthPx * item.xFraction).roundToInt()
    val colors = Ls.colors
    Column(
        Modifier
            .offset { IntOffset(baseX, baseY) }
            .graphicsLayer {
                this.alpha = alpha
                scaleX = if (reduced) 1f else scale
                scaleY = if (reduced) 1f else scale
            },
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(2.dp),
    ) {
        LsText(
            item.emoji,
            style = Ls.type.heroTitle.copy(fontSize = if (Ls.metrics.isTv) 68.sp else 54.sp, lineHeight = 64.sp),
            color = colors.text,
        )
        if (item.author.isNotBlank()) {
            LsText(
                item.author,
                Modifier
                    .clip(RoundedCornerShape(50))
                    .background(colors.bg.copy(alpha = 0.74f))
                    .padding(horizontal = 8.dp, vertical = 2.dp),
                style = Ls.type.cardMeta.copy(fontSize = 12.sp, fontWeight = FontWeight.ExtraBold),
                color = colors.text,
                maxLines = 1,
            )
        }
    }
}

@Composable
private fun NoteFlashBubble(flash: NoteFlash) {
    val colors = Ls.colors
    val dotColor = NotesTimelineLogic.parseHexColor(flash.colorHex, colors.accent)
    val initial = flash.author.trim().firstOrNull()?.uppercase() ?: "?"
    Row(
        Modifier
            .clip(RoundedCornerShape(14.dp))
            .background(colors.surface.copy(alpha = 0.92f))
            .border(1.dp, colors.line2, RoundedCornerShape(14.dp))
            .padding(horizontal = 12.dp, vertical = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Box(
            Modifier.size(26.dp).clip(RoundedCornerShape(7.dp)).background(dotColor),
            contentAlignment = Alignment.Center,
        ) {
            LsText(initial, style = Ls.type.cardMeta.copy(fontSize = 12.sp, fontWeight = FontWeight.ExtraBold), color = Color.White)
        }
        LsText(flash.author, style = Ls.type.body15.copy(fontSize = 13.sp, fontWeight = FontWeight.ExtraBold), color = colors.text, maxLines = 1)
        LsText("·", style = Ls.type.body15.copy(fontSize = 13.sp), color = colors.soft)
        LsText(flash.body, style = Ls.type.body15.copy(fontSize = 14.sp), color = colors.text, maxLines = 2)
    }
}
