package app.laststream.ui.screens.player

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.laststream.core.model.FriendNote
import app.laststream.ui.design.Ls
import app.laststream.ui.design.LsIcon
import app.laststream.ui.design.LsIcons
import app.laststream.ui.design.LsImage
import app.laststream.ui.design.LsText
import kotlin.math.abs
import kotlin.math.floor
import kotlin.math.roundToInt

/** État d'ordonnancement d'une demande de vignette d'aperçu (`SeekState` dans `thumbs.ts`). */
data class ScrubSeekState(
    val nowMs: Long,
    val bucket: Int,
    val lastMoveAtMs: Long,
    val lastSeekAtMs: Long,
    val pendingBucket: Int?,
    val cached: Boolean,
)

/** Contexte d'autorisation des vignettes d'aperçu (`ThumbContext` dans `thumbs.ts`). */
data class ScrubThumbContext(
    val enabled: Boolean,
    val hasSource: Boolean,
    val durationSec: Double,
    val bandwidthKbps: Int? = null,
    val torrentBuffering: Boolean = false,
)

/** Cache LRU d'images d'aperçu indexées par seau de 10 s (`FrameCache` dans `thumbs.ts`). */
class ScrubFrameCache<T>(private val capacity: Int = ScrubThumbLogic.CACHE_FRAMES) {
    private val map = LinkedHashMap<Int, T>(capacity + 1, 0.75f, true)

    val size: Int get() = map.size

    fun has(bucket: Int): Boolean = map.containsKey(bucket)

    fun get(bucket: Int): T? = map[bucket]

    fun set(bucket: Int, value: T) {
        map[bucket] = value
        while (map.size > capacity) {
            val oldest = map.keys.firstOrNull() ?: break
            map.remove(oldest)
        }
    }

    fun nearest(bucket: Int): Pair<Int, T>? {
        var best: Int? = null
        for (k in map.keys) {
            if (best == null || abs(k - bucket) < abs(best - bucket)) best = k
        }
        return best?.let { it to map.getValue(it) }
    }

    fun clear() = map.clear()
}

/**
 * Logique pure des vignettes de prévisualisation au survol de la timeline (port de `apps/web/src/player/thumbs.ts`) :
 * seaux de 10 s, cadence des requêtes, autorisation selon débit/durée, dimensions au ratio et bornage de la bulle.
 */
object ScrubThumbLogic {
    const val BUCKET_SECONDS = 10
    const val CACHE_FRAMES = 60
    const val MIN_SEEK_INTERVAL_MS = 150L
    const val REST_MS = 90L
    const val MIN_BANDWIDTH_KBPS = 4000
    const val THUMB_W = 240
    const val THUMB_H = 135
    const val THUMB_MAX_H = 180

    fun bucketOf(timeSec: Double, size: Int = BUCKET_SECONDS): Int {
        if (!timeSec.isFinite() || size <= 0) return 0
        return floor(timeSec / size).toInt().coerceAtLeast(0)
    }

    fun bucketTime(bucket: Int, durationSec: Double, size: Int = BUCKET_SECONDS): Double {
        val mid = bucket * size + size / 2.0
        return if (durationSec > 1.0) mid.coerceAtMost(durationSec - 1.0) else mid
    }

    fun shouldSeek(s: ScrubSeekState): Boolean {
        if (s.cached || s.pendingBucket == s.bucket) return false
        if (s.nowMs - s.lastMoveAtMs < REST_MS) return false
        return s.nowMs - s.lastSeekAtMs >= MIN_SEEK_INTERVAL_MS
    }

    fun thumbsAllowed(c: ScrubThumbContext): Boolean {
        if (!c.enabled || !c.hasSource || !(c.durationSec > 30.0)) return false
        if (c.bandwidthKbps != null && c.bandwidthKbps < MIN_BANDWIDTH_KBPS) return false
        return !c.torrentBuffering
    }

    fun thumbSize(videoWidth: Int, videoHeight: Int): Pair<Int, Int> {
        if (videoWidth <= 0 || videoHeight <= 0) return THUMB_W to THUMB_H
        val h = ((THUMB_W.toDouble() * videoHeight) / videoWidth).roundToInt()
        if (h <= THUMB_MAX_H) return THUMB_W to h.coerceAtLeast(1)
        val w = ((THUMB_MAX_H.toDouble() * videoWidth) / videoHeight).roundToInt().coerceAtLeast(1)
        return w to THUMB_MAX_H
    }

    fun clampPreviewX(cursorPx: Float, barWidthPx: Float, previewWidthPx: Float): Float =
        MarkbarLogic.clampTooltipX(cursorPx, barWidthPx, previewWidthPx)
}

/**
 * Vignette de prévisualisation au survol ou au déplacement sur la barre de progression
 * (réf. `apps/web/src/player/thumbview.ts`) : miniature au ratio de la vidéo, horodatage superposé,
 * chapitre / segment et notes d'amis éventuelles.
 */
@Composable
internal fun ScrubThumbPreview(
    info: SeekHoverInfo,
    cursorPx: Float,
    barWidthPx: Float,
    thumbnailUrl: String? = null,
    videoWidth: Int = 16,
    videoHeight: Int = 9,
    modifier: Modifier = Modifier,
) {
    val colors = Ls.colors
    val density = LocalDensity.current
    val (rawW, rawH) = remember(videoWidth, videoHeight) { ScrubThumbLogic.thumbSize(videoWidth, videoHeight) }
    val thumbW = (rawW * 0.85f).dp
    val thumbH = (rawH * 0.85f).dp
    var cardWidthPx by remember { mutableFloatStateOf(with(density) { thumbW.toPx() }) }
    var cardHeightPx by remember { mutableFloatStateOf(with(density) { (thumbH + 34.dp).toPx() }) }
    val xPx = ScrubThumbLogic.clampPreviewX(cursorPx, barWidthPx, cardWidthPx).roundToInt()
    val gapPx = with(density) { 12.dp.roundToPx() }
    val yOffsetPx = -(cardHeightPx.roundToInt() + gapPx)
    val shape = RoundedCornerShape(12.dp)

    Column(
        modifier
            .testTag("scrub-thumb-preview")
            .offset { IntOffset(xPx, yOffsetPx) }
            .onSizeChanged {
                cardWidthPx = it.width.toFloat().coerceAtLeast(1f)
                cardHeightPx = it.height.toFloat().coerceAtLeast(1f)
            }
            .widthIn(min = thumbW, max = 260.dp)
            .shadow(14.dp, shape)
            .clip(shape)
            .background(Color(0xF5110F18))
            .border(1.dp, colors.line2, shape),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        ScrubThumbFrame(thumbW, thumbH, thumbnailUrl, info.label ?: info.clock, info.clock)
        if (info.label != null || info.quote != null || info.hoveredNotes.isNotEmpty()) {
            ScrubPreviewCaption(info)
        }
    }
}

@Composable
private fun ScrubThumbFrame(
    thumbW: androidx.compose.ui.unit.Dp,
    thumbH: androidx.compose.ui.unit.Dp,
    thumbnailUrl: String?,
    description: String,
    clock: String,
) {
    val colors = Ls.colors
    Box(Modifier.width(thumbW).height(thumbH).background(Color(0xFF0A0910))) {
        if (!thumbnailUrl.isNullOrBlank()) {
            LsImage(thumbnailUrl, description, Modifier.fillMaxSize())
        } else {
            Box(
                Modifier.fillMaxSize().background(
                    Brush.linearGradient(listOf(Color(0xFF1D1829), Color(0xFF0D0B14))),
                ),
                contentAlignment = Alignment.Center,
            ) {
                LsIcon(LsIcons.Film, tint = colors.onMedia.copy(alpha = 0.25f), size = 28.dp)
            }
        }
        Box(
            Modifier
                .align(Alignment.BottomCenter)
                .padding(bottom = 6.dp)
                .clip(RoundedCornerShape(6.dp))
                .background(Color(0xD90A0910))
                .padding(horizontal = 8.dp, vertical = 2.dp),
        ) {
            LsText(
                clock,
                style = Ls.type.contLeft.copy(fontSize = 12.sp, fontWeight = FontWeight.ExtraBold),
                color = colors.text,
                maxLines = 1,
            )
        }
    }
}

@Composable
private fun ScrubPreviewCaption(info: SeekHoverInfo) {
    val colors = Ls.colors
    Column(
        Modifier.padding(horizontal = 10.dp, vertical = 6.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(2.dp),
    ) {
        info.label?.let {
            LsText(it, style = Ls.type.cardMeta.copy(fontSize = 12.sp, fontWeight = FontWeight.Bold), color = colors.accent, maxLines = 1)
        }
        info.quote?.let {
            LsText(it, style = Ls.type.cardMeta.copy(fontSize = 11.sp), color = colors.soft, maxLines = 2)
        }
        info.hoveredNotes.take(2).forEach { ScrubNoteRow(it) }
    }
}

@Composable
private fun ScrubNoteRow(note: FriendNote) {
    val colors = Ls.colors
    val dotColor = NotesTimelineLogic.parseHexColor(note.authorColor, colors.accent)
    Row(horizontalArrangement = Arrangement.spacedBy(5.dp), verticalAlignment = Alignment.CenterVertically) {
        Box(Modifier.size(7.dp).clip(CircleShape).background(dotColor))
        LsText(note.authorName, style = Ls.type.contLeft.copy(fontSize = 11.sp, fontWeight = FontWeight.ExtraBold), color = colors.text, maxLines = 1)
        LsText(note.body, style = Ls.type.cardMeta.copy(fontSize = if (note.emoji) 14.sp else 11.sp), color = colors.soft, maxLines = 1)
    }
}
