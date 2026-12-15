package app.laststream.ui.screens.discover

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.RoundedCornerShape
import app.laststream.ui.design.LsIcon
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.laststream.core.i18n.Strings
import app.laststream.ui.design.FocusableCard
import app.laststream.ui.design.LocalLsColors
import app.laststream.ui.design.LocalLsMetrics
import app.laststream.ui.design.LocalLsType
import app.laststream.ui.design.LsButton
import app.laststream.ui.design.LsButtonKind
import app.laststream.ui.design.LsImage
import app.laststream.ui.design.LsText
import app.laststream.ui.screens.browse.SkeletonRows
import app.laststream.ui.shell.LocalPageInsets

/** Page en colonne : marges de la coque en haut (sauf [fullBleed] : l'affiche passe sous la barre) et en bas. */
@Composable
fun PageColumn(modifier: Modifier = Modifier, fullBleed: Boolean = false, content: LazyListScope.() -> Unit) {
    val metrics = LocalLsMetrics.current
    val insets = LocalPageInsets.current
    LazyColumn(
        modifier.fillMaxSize(),
        state = rememberLazyListState(),
        contentPadding = PaddingValues(top = if (fullBleed) 0.dp else insets.top + metrics.topbarHeight + 20.dp, bottom = insets.bottom + 96.dp),
        verticalArrangement = Arrangement.spacedBy(metrics.rowsGap),
        content = content,
    )
}

/** Carte d'un mode ou d'un lien (`.pk-mode`, `.st-link`) : pictogramme accent, titre, phrase. */
@Composable
fun ModeTile(icon: ImageVector, title: String, desc: String, onClick: () -> Unit, modifier: Modifier = Modifier, width: Dp = 300.dp) {
    val colors = LocalLsColors.current
    val type = LocalLsType.current
    FocusableCard(onClick, modifier.width(width), grow = 1.03f, contentDescription = title) {
        val shape = RoundedCornerShape(14.dp)
        Column(
            Modifier.fillMaxWidth().cardMedia(14.dp).clip(shape).background(colors.surface).border(1.dp, colors.line, shape).padding(20.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            LsIcon(icon, tint = colors.accent, size = 26.dp)
            LsText(title, style = type.rowTitle.copy(fontSize = 18.sp), maxLines = 1)
            LsText(desc, style = type.bodySmall, color = colors.muted, maxLines = 3)
        }
    }
}

/**
 * Tuile 16:9 nommée (`.coll-tile`, `.svc-tile`) : image de couverture voilée ou aplat de [tint], nom en gras en bas
 * à gauche.
 */
@Composable
fun NamedTile(name: String, onClick: () -> Unit, modifier: Modifier = Modifier, imageUrl: String? = null, tint: Color? = null, width: Dp = Dp.Unspecified) {
    val colors = LocalLsColors.current
    val metrics = LocalLsMetrics.current
    FocusableCard(onClick, modifier.width(width), grow = metrics.landGrow, contentDescription = name) {
        Box(Modifier.fillMaxWidth().aspectRatio(16f / 9f).cardMedia(metrics.cardRadius).background(tint ?: colors.surface2)) {
            if (imageUrl != null) {
                LsImage(imageUrl, null, Modifier.matchParentSize())
                Box(Modifier.matchParentSize().background(Brush.verticalGradient(0.3f to Color.Transparent, 1f to Color.Black.copy(alpha = 0.85f))))
            }
            LsText(
                name, Modifier.align(Alignment.BottomStart).padding(14.dp),
                style = LocalLsType.current.tileName.copy(fontSize = 17.sp, fontWeight = FontWeight.ExtraBold), color = Color.White, maxLines = 2,
            )
        }
    }
}

/** Contenu d'un [Load] : squelettes pendant le chargement, message et « Réessayer » en cas d'échec, sinon [content]. */
@Composable
fun <T> LoadGate(load: Load<T>, failed: String, modifier: Modifier = Modifier, skeleton: @Composable () -> Unit = { SkeletonRows(2) }, content: @Composable (T) -> Unit) {
    val v = load.value
    when {
        v != null -> content(v)
        load.error != null -> Column(modifier.padding(horizontal = LocalLsMetrics.current.gutter), verticalArrangement = Arrangement.spacedBy(14.dp)) {
            LsText(failed, style = LocalLsType.current.body15, color = LocalLsColors.current.dim)
            LsButton(Strings.current.retry, load::retry, kind = LsButtonKind.Ghost)
        }
        else -> skeleton()
    }
}
