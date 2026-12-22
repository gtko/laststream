package app.laststream.ui.screens.player

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Canvas
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.FilterQuality
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.Paint
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.laststream.core.repo.AuthState
import app.laststream.core.model.SensitiveCategory
import app.laststream.player.PlayerEngine
import app.laststream.ui.design.Ls
import app.laststream.ui.design.LsButton
import app.laststream.ui.design.LsButtonKind
import app.laststream.ui.design.LsButtonSize
import app.laststream.ui.design.LsIcon
import app.laststream.ui.design.LsIcons
import app.laststream.ui.design.LsText
import app.laststream.ui.nav.LocalAppGraph
import app.laststream.ui.screens.detail.tx
import app.laststream.ui.screens.settings.PrefsMapping
import app.laststream.ui.screens.settings.rememberAppPreferences

/** Réglage du profil : catégories à masquer et mode (`true` : écran noir au lieu du flou). */
@Composable
private fun sensitiveChoice(): Pair<Set<SensitiveCategory>, Boolean> {
    val raw = rememberAppPreferences().options.sensitive.value
    return remember(raw) { PrefsMapping.sensitiveOf(raw).let { (ids, mode) -> SensitiveCategory.of(ids) to (mode == "hide") } }
}

/** Analyse tant que le profil a choisi au moins une catégorie ; un échec est annoncé, jamais passé sous silence. */
@Composable
internal fun SensitiveEffect(watch: SensitiveWatch, toast: (String) -> Unit) {
    val (wanted, _) = sensitiveChoice()
    LaunchedEffect(watch, wanted) {
        watch.run(wanted) { toast(tx("Le masquage des scènes sensibles n’a pas pu démarrer.", "Hiding sensitive scenes could not start.")) }
    }
}

/** Masque opaque sur toute l'image, sous les commandes : couleurs floues de la scène, ou noir. */
@Composable
internal fun SensitiveMask(watch: SensitiveWatch) {
    if (!watch.hidden) return
    val (_, black) = sensitiveChoice()
    val image = remember(watch.blurred, black) { if (black || watch.blurred.isEmpty()) null else blurImage(watch.blurred) }
    Box(
        Modifier.testTag("sensitive-mask").fillMaxSize().background(Color.Black).drawBehind {
            if (image != null) drawImage(image, dstSize = IntSize(size.width.toInt(), size.height.toInt()), filterQuality = FilterQuality.High)
        },
    )
}

private fun blurImage(colors: List<Int>): ImageBitmap {
    val out = ImageBitmap(SensitiveBlur.COLS, SensitiveBlur.ROWS)
    val canvas = Canvas(out)
    colors.forEachIndexed { i, c ->
        val at = Offset((i % SensitiveBlur.COLS).toFloat(), (i / SensitiveBlur.COLS).toFloat())
        canvas.drawRect(Rect(at, Size(1f, 1f)), Paint().apply { color = Color(c); isAntiAlias = false })
    }
    return out
}

/**
 * Étiquette « Scène masquée : … » avec « Afficher », absent d'un profil enfant. À la télécommande ([grabFocus]) le bouton
 * prend la sélection en apparaissant et la rend en partant ([onFocus]).
 */
@Composable
internal fun SensitiveTag(watch: SensitiveWatch, modifier: Modifier = Modifier, grabFocus: Boolean = false, onFocus: (Boolean) -> Unit = {}) {
    if (!watch.hidden) return
    val auth by LocalAppGraph.current.auth.state.collectAsState()
    val kid = (auth as? AuthState.SignedIn)?.profile?.kid == true
    val colors = Ls.colors
    val names = watch.decision.reasons.map { sensitiveName(it) }.joinToString(", ")
    Row(
        modifier.clip(RoundedCornerShape(14.dp)).background(colors.surface.copy(alpha = 0.95f))
            .border(1.dp, colors.line2, RoundedCornerShape(14.dp)).padding(horizontal = 14.dp, vertical = 10.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        LsIcon(LsIcons.Info, tint = colors.accent, size = 18.dp)
        LsText(tx("Scène masquée : $names", "Scene hidden: $names"), style = Ls.type.body15.copy(fontSize = 14.sp, fontWeight = FontWeight.Bold), color = colors.text, maxLines = 1)
        if (!kid) RevealButton(watch::reveal, grabFocus, onFocus)
    }
}

@Composable
private fun RevealButton(onReveal: () -> Unit, grabFocus: Boolean, onFocus: (Boolean) -> Unit) {
    val focus = remember { FocusRequester() }
    var focused by remember { mutableStateOf(false) }
    LaunchedEffect(grabFocus) { if (grabFocus) runCatching { focus.requestFocus() } }
    DisposableEffect(Unit) { onDispose { if (focused) onFocus(false) } }
    LsButton(
        tx("Afficher", "Show"), onReveal,
        Modifier.onFocusChanged { focused = it.hasFocus; onFocus(it.hasFocus) },
        kind = LsButtonKind.Ghost, size = LsButtonSize.Small, focusRequester = focus,
    )
}

private fun sensitiveName(c: SensitiveCategory): String = when (c) {
    SensitiveCategory.Nudity -> tx("nudité", "nudity")
    SensitiveCategory.Suggestive -> tx("scène suggestive", "suggestive scene")
    SensitiveCategory.Blood -> tx("sang", "blood")
    SensitiveCategory.Monster -> tx("monstre", "monster")
}

/** Tout en un pour un lecteur simple (direct TV) : analyse, masque, étiquette et annonce d'échec. */
@Composable
internal fun BoxScope.SensitiveGuard(engine: PlayerEngine) {
    val scenes = LocalAppGraph.current.sensitive
    val watch = remember(engine, scenes) { SensitiveWatch(engine, scenes) }
    var failure by remember(watch) { mutableStateOf<String?>(null) }
    SensitiveEffect(watch) { failure = it }
    SensitiveMask(watch)
    val top = Modifier.align(Alignment.TopCenter).padding(top = 76.dp, start = 20.dp, end = 20.dp)
    SensitiveTag(watch, top)
    failure?.let { LsText(it, top, style = Ls.type.body15, color = Ls.colors.onMedia) }
}
