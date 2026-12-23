package app.laststream.ui.design

import androidx.compose.ui.focus.focusProperties
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.DisposableEffect
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.focusGroup
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.State
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.delay

// ---------- Squelettes ----------

/** Reflet partagé des squelettes d'un écran (un seul animateur, lu au dessin : aucune recomposition par image). */
@Composable
fun rememberShimmer(): State<Float> {
    val perf = LocalLsPerf.current
    if (perf.lite || perf.reducedMotion) return remember { mutableStateOf(-2f) }
    val t = rememberInfiniteTransition(label = "shimmer")
    return t.animateFloat(-1f, 1f, infiniteRepeatable(tween(LsDurations.SHIMMER, easing = LsEasing.EaseInOut), RepeatMode.Restart), label = "shimmerX")
}

/**
 * Squelette (`.sk`) : bloc `--surface` arrondi, reflet `ink` 6 % qui le traverse en 1,4 s. Mode lite et mouvement réduit :
 * pas de reflet (le web coupe l'animation sur les box TV).
 */
@Composable
fun LsSkeleton(modifier: Modifier = Modifier, radius: Dp = 12.dp, shimmer: State<Float> = rememberShimmer()) {
    val colors = LocalLsColors.current
    val glow = colors.ink.copy(alpha = 0.06f)
    Box(
        modifier.clip(RoundedCornerShape(radius)).background(colors.surface).drawWithContent {
            drawContent()
            val x = shimmer.value
            if (x < -1.5f) return@drawWithContent
            val w = size.width
            val start = x * w
            drawRect(Brush.horizontalGradient(listOf(Color.Transparent, glow, Color.Transparent), startX = start, endX = start + w))
        },
    )
}

/** Rangée en chargement : titre et affiches (`.sk-line`, `.sk-card` 200×300). */
@Composable
fun SkeletonRow(modifier: Modifier = Modifier, count: Int = 6, startPadding: Dp = LocalLsMetrics.current.gutter) {
    val metrics = LocalLsMetrics.current
    val shimmer = rememberShimmer()
    Column(modifier.padding(start = startPadding), verticalArrangement = Arrangement.spacedBy(14.dp)) {
        LsSkeleton(Modifier.width(260.dp).height(20.dp), radius = 6.dp, shimmer = shimmer)
        Row(horizontalArrangement = Arrangement.spacedBy(metrics.rowItemGap)) {
            repeat(count) { LsSkeleton(Modifier.width(metrics.posterWidth).height(metrics.posterWidth * 1.5f), shimmer = shimmer) }
        }
    }
}

// ---------- Notification ----------

/** Message court en bas de l'écran (`.toast`), avec action facultative (« Annuler »). */
@Stable
class LsToastState {
    internal var current by mutableStateOf<ToastData?>(null)
        private set
    private var serial = 0

    fun show(message: String, actionLabel: String? = null, durationMs: Long = 3200, onAction: (() -> Unit)? = null) {
        current = ToastData(++serial, message, actionLabel, onAction, durationMs)
    }

    fun dismiss() {
        current = null
    }
}

internal data class ToastData(val id: Int, val message: String, val actionLabel: String?, val onAction: (() -> Unit)?, val durationMs: Long)

@Composable
fun rememberToastState(): LsToastState = remember { LsToastState() }

/**
 * Hôte de la notification, à poser en bas de l'écran : pastille claire (`--text` sur `--bg`), arrive du bas (20 dp) en
 * fondu, courbe `--m-ease-out` 280 ms.
 */
@Composable
fun LsToastHost(state: LsToastState, modifier: Modifier = Modifier) {
    val colors = LocalLsColors.current
    val type = LocalLsType.current
    val reduced = LocalLsPerf.current.reducedMotion
    val data = state.current
    var shown by remember { mutableStateOf<ToastData?>(null) }
    val k = remember { Animatable(0f) }
    LaunchedEffect(data) {
        if (data != null) {
            shown = data
            k.animateTo(1f, LsMotion.tween(LsDurations.TOAST, LsEasing.Out, reduced = reduced))
            delay(data.durationMs)
            state.dismiss()
        } else {
            k.animateTo(0f, LsMotion.tween(LsDurations.TOAST, LsEasing.Out, reduced = reduced))
            shown = null
        }
    }
    val d = shown ?: return
    Box(modifier.fillMaxWidth().padding(bottom = 28.dp), contentAlignment = Alignment.BottomCenter) {
        Row(
            Modifier
                .graphicsLayer { alpha = k.value; translationY = (1f - k.value) * 20.dp.toPx() }
                .clip(RoundedCornerShape(50))
                .background(colors.text)
                .padding(horizontal = 20.dp, vertical = 12.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(16.dp),
        ) {
            LsText(d.message, style = type.toast, color = colors.bg, maxLines = 2)
            if (d.actionLabel != null && d.onAction != null) {
                LsText(
                    d.actionLabel,
                    Modifier.clickable { d.onAction.invoke(); state.dismiss() }.padding(horizontal = 4.dp, vertical = 6.dp),
                    style = type.toast.copy(fontWeight = androidx.compose.ui.text.font.FontWeight.ExtraBold),
                    color = colors.accent,
                    maxLines = 1,
                )
            }
        }
    }
}

// ---------- Dialogue ----------

/**
 * Modale (`.modal-backdrop` + `.modal`) dessinée dans l'arbre, à poser à la racine de l'écran : voile en fondu (200 ms),
 * fenêtre qui arrive de 12 dp en grossissant de 94 % à 100 % (280 ms, `--m-ease-out` ; TV : fondu seul). Retour ou
 * Échap ferme ; le focus entre dans la fenêtre à l'ouverture.
 */
@Composable
fun LsDialog(
    visible: Boolean,
    onDismiss: () -> Unit,
    modifier: Modifier = Modifier,
    title: String? = null,
    maxWidth: Dp = 560.dp,
    showClose: Boolean = true,
    content: @Composable ColumnScope.() -> Unit,
) {
    val colors = LocalLsColors.current
    val metrics = LocalLsMetrics.current
    val reduced = LocalLsPerf.current.reducedMotion
    val k = remember { Animatable(0f) }
    var present by remember { mutableStateOf(visible) }
    LaunchedEffect(visible) {
        if (visible) {
            present = true
            k.animateTo(1f, LsMotion.tween(LsDurations.MODAL_ZOOM, LsEasing.Out, reduced = reduced))
        } else {
            k.animateTo(0f, LsMotion.tween(LsDurations.MODAL_FADE, LsEasing.Standard, reduced = reduced))
            present = false
        }
    }
    if (!present) return
    val nav = LocalDpadNav.current
    val zone = remember { NavZone("fenêtre") }
    DisposableEffect(zone) {
        nav.open(zone)
        onDispose { nav.close(zone) }
    }
    val focus = remember { FocusRequester() }
    LaunchedEffect(Unit) {
        // La fenêtre est composée au passage suivant : quelques essais.
        repeat(10) {
            if (runCatching { focus.requestFocus(androidx.compose.ui.focus.FocusDirection.Enter) }.getOrElse { false }) return@LaunchedEffect
            delay(32)
        }
    }
    Box(
        modifier
            .fillMaxSize()
            .graphicsLayer { alpha = k.value }
            .background(colors.backdrop)
            .focusProperties { canFocus = false }
            .clickable(remember { MutableInteractionSource() }, indication = null, onClick = onDismiss)
            .onBackKey { onDismiss() }
            .padding(16.dp),
        contentAlignment = Alignment.Center,
    ) {
        val zoom = !metrics.isTv
        CompositionLocalProvider(LocalNavZone provides zone) {
            Column(
                Modifier
                    .widthIn(max = maxWidth)
                    .fillMaxWidth()
                    .graphicsLayer {
                        if (zoom) {
                            val s = 0.94f + 0.06f * k.value
                            scaleX = s
                            scaleY = s
                            translationY = (1f - k.value) * 12.dp.toPx()
                        }
                    }
                    .clip(RoundedCornerShape(20.dp))
                    .background(colors.surface)
                    .border(1.dp, colors.line2, RoundedCornerShape(20.dp))
                    .focusProperties { canFocus = false }
                    .clickable(remember { MutableInteractionSource() }, indication = null) {}
                    .focusRequester(focus)
                    .focusGroup()
                    .padding(28.dp),
                verticalArrangement = Arrangement.spacedBy(14.dp),
            ) {
                if (title != null || showClose) {
                    Box(Modifier.fillMaxWidth()) {
                        if (title != null) LsText(title, Modifier.padding(end = 48.dp), style = LocalLsType.current.dialogTitle)
                        if (showClose) {
                            LsRoundButton(LsIcons.Close, onDismiss, "Fermer", Modifier.align(Alignment.TopEnd), size = 44.dp)
                        }
                    }
                }
                content()
            }
        }
    }
}

/** Gradient « du bas vers le fond » réutilisable (voiles des cartes et bandeaux). */
fun bottomShade(bg: Color, from: Float = 0f, to: Float = 0.92f): Brush =
    Brush.verticalGradient(listOf(bg.copy(alpha = from), bg.copy(alpha = to)))
