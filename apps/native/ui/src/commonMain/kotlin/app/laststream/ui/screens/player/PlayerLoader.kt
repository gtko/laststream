package app.laststream.ui.screens.player

import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.focusGroup
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.blur
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import app.laststream.core.i18n.Strings
import app.laststream.core.model.CastMember
import app.laststream.ui.design.Ls
import app.laststream.ui.design.LsButton
import app.laststream.ui.design.LsButtonKind
import app.laststream.ui.design.LsButtonSize
import app.laststream.ui.design.LsImage
import app.laststream.ui.design.LsText
import app.laststream.ui.screens.detail.tx

/** Contenu à lire pendant le chargement cinéma (`loadContext.ts`). */
@Immutable
data class CinemaLoadContext(
    val label: String,
    val text: String,
    val cast: List<CastMember> = emptyList(),
)

/** Modèle de l'écran de chargement cinéma (`loaderView.ts`). */
@Immutable
internal data class CinemaLoaderModel(
    val backdropUrl: String?,
    val logoUrl: String?,
    val title: String,
    val episodeLine: String?,
    val step: Int,
    val message: String,
    val sourceLabel: String?,
    val context: CinemaLoadContext? = null,
    val canChooseSource: Boolean = false,
)

/** Construction pure du contexte de chargement (« Précédemment », résumé, casting). */
object CinemaLoaderLogic {
    fun buildContext(
        recap: Recap?,
        overview: String?,
        cast: List<CastMember>,
        french: Boolean = true,
    ): CinemaLoadContext? {
        val recapText = recap?.last?.text?.trim().orEmpty()
        val synText = overview?.trim().orEmpty()
        val label = when {
            recapText.isNotEmpty() -> if (french) "Précédemment" else "Previously"
            synText.isNotEmpty() -> if (french) "Résumé" else "Synopsis"
            else -> ""
        }
        val text = recapText.ifEmpty { synText }
        val people = cast.take(4)
        if (text.isEmpty() && people.isEmpty()) return null
        return CinemaLoadContext(label, text, people)
    }
}

/**
 * Écran de chargement cinéma (`apps/web/src/player/loaderView.ts` + `player-loading.css`) :
 * fond flouté et assombri avec vignettage, logo du titre, bloc « Précédemment / Résumé + Avec » à gauche quand
 * disponible, et carte en verre animée (anneau + barre en 4 segments + « Choisir moi-même » / « Annuler »).
 */
@Composable
internal fun CinemaLoadingView(
    model: CinemaLoaderModel,
    onCancel: () -> Unit,
    onChooseSource: () -> Unit = {},
    cancelFocus: FocusRequester? = null,
) {
    val split = model.context != null && !Ls.metrics.isMobile
    Box(Modifier.fillMaxSize().background(Ls.colors.bg)) {
        CinemaBackdrop(model.backdropUrl)
        if (split) {
            CinemaContextColumn(model, Modifier.align(Alignment.CenterStart).padding(start = 72.dp, end = 48.dp, top = 72.dp, bottom = 72.dp))
            CinemaStatusCard(model, compact = true, onCancel = onCancel, onChooseSource = onChooseSource, cancelFocus = cancelFocus, modifier = Modifier.align(Alignment.BottomEnd).padding(end = 64.dp, bottom = 72.dp))
        } else {
            CinemaCenteredLoading(model, onCancel, onChooseSource, cancelFocus, Modifier.align(Alignment.Center))
        }
    }
}

@Composable
private fun CinemaCenteredLoading(
    model: CinemaLoaderModel,
    onCancel: () -> Unit,
    onChooseSource: () -> Unit,
    cancelFocus: FocusRequester?,
    modifier: Modifier = Modifier,
) {
    val epSize = if (Ls.metrics.isTv) 22.sp else 17.sp
    Column(modifier.padding(24.dp), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(18.dp)) {
        Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(10.dp)) {
            PlayerTitleArt(model.logoUrl, model.title, 84.dp, 420.dp, 28f)
            model.episodeLine?.let { LsText(it, style = Ls.type.rowTitle.copy(fontSize = epSize), color = Ls.colors.soft, maxLines = 1) }
        }
        CinemaStatusCard(model, compact = false, onCancel = onCancel, onChooseSource = onChooseSource, cancelFocus = cancelFocus)
    }
}

@Composable
private fun CinemaBackdrop(backdropUrl: String?) {
    val colors = Ls.colors
    val blurMod = if (Ls.perf.lite) Modifier.fillMaxSize() else Modifier.fillMaxSize().blur(18.dp)
    LsImage(backdropUrl, null, blurMod)
    Box(Modifier.fillMaxSize().background(colors.shade.copy(alpha = 0.58f)))
    Box(
        Modifier.fillMaxSize().background(
            Brush.radialGradient(
                listOf(colors.bg.copy(alpha = 0.25f), colors.bg.copy(alpha = 0.88f)),
                radius = 1500f,
            ),
        ),
    )
    Box(
        Modifier.fillMaxSize().background(
            Brush.horizontalGradient(
                listOf(colors.bg.copy(alpha = 0.82f), colors.bg.copy(alpha = 0.32f), colors.bg.copy(alpha = 0.45f)),
            ),
        ),
    )
}

@Composable
private fun CinemaContextColumn(model: CinemaLoaderModel, modifier: Modifier = Modifier) {
    val colors = Ls.colors
    val tv = Ls.metrics.isTv
    val ctx = model.context ?: return
    Column(modifier.widthIn(max = if (tv) 640.dp else 540.dp), verticalArrangement = Arrangement.spacedBy(16.dp)) {
        PlayerTitleArt(model.logoUrl, model.title, if (tv) 96.dp else 82.dp, 420.dp, 34f)
        model.episodeLine?.let { LsText(it, style = Ls.type.rowTitle.copy(fontSize = if (tv) 22.sp else 18.sp), color = colors.text, maxLines = 1) }
        if (ctx.text.isNotEmpty()) CinemaContextSynopsis(ctx.label, ctx.text, tv)
        if (ctx.cast.isNotEmpty()) CinemaCastRow(ctx.cast)
    }
}

@Composable
private fun CinemaContextSynopsis(label: String, text: String, tv: Boolean) {
    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        LsText(label, style = Ls.type.eyebrow.copy(fontSize = 12.sp, fontWeight = FontWeight.ExtraBold, letterSpacing = 0.12.em), color = Ls.colors.dim, uppercase = true)
        LsText(text, style = Ls.type.body15.copy(fontSize = if (tv) 19.sp else 15.5.sp, lineHeight = 1.5.em), color = Ls.colors.soft, maxLines = 4)
    }
}

@Composable
private fun CinemaCastRow(cast: List<CastMember>) {
    val colors = Ls.colors
    val avatarSize = if (Ls.metrics.isTv) 64.dp else 54.dp
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        LsText(tx("Avec", "Starring"), style = Ls.type.eyebrow.copy(fontSize = 12.sp, fontWeight = FontWeight.ExtraBold, letterSpacing = 0.12.em), color = colors.dim, uppercase = true)
        Row(horizontalArrangement = Arrangement.spacedBy(14.dp)) {
            cast.take(4).forEach { person ->
                Column(Modifier.width(76.dp), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(5.dp)) {
                    LsImage(person.photoUrl, person.name, Modifier.size(avatarSize).clip(CircleShape).background(colors.onMedia.copy(alpha = 0.08f)))
                    LsText(person.name, style = Ls.type.cardMeta.copy(fontSize = 12.sp, fontWeight = FontWeight.Bold, textAlign = TextAlign.Center), color = colors.text, maxLines = 2)
                    person.character?.takeIf { it.isNotBlank() }?.let {
                        LsText(it, style = Ls.type.contLeft.copy(fontSize = 11.sp, textAlign = TextAlign.Center), color = colors.dim, maxLines = 1)
                    }
                }
            }
        }
    }
}

@Composable
private fun CinemaStatusCard(
    model: CinemaLoaderModel,
    compact: Boolean,
    onCancel: () -> Unit,
    onChooseSource: () -> Unit,
    cancelFocus: FocusRequester?,
    modifier: Modifier = Modifier,
) {
    val colors = Ls.colors
    val padH = if (compact) 20.dp else 26.dp
    val padV = if (compact) 18.dp else 22.dp
    Column(
        modifier
            .widthIn(max = if (compact) 410.dp else 440.dp)
            .fillMaxWidth()
            .clip(RoundedCornerShape(22.dp))
            .background(colors.bg.copy(alpha = 0.82f))
            .border(1.dp, colors.onMedia.copy(alpha = 0.12f), RoundedCornerShape(22.dp))
            .focusGroup()
            .padding(horizontal = padH, vertical = padV),
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        if (!compact) SpinnerRing(64.dp, 4.dp, 1300, Modifier.align(Alignment.CenterHorizontally).padding(bottom = 4.dp))
        CinemaStatusHeader(model.message, model.sourceLabel)
        CinemaLoadingSteps(model.step)
        CinemaStatusButtons(model.canChooseSource, onChooseSource, onCancel, cancelFocus)
    }
}

@Composable
private fun CinemaStatusHeader(message: String, sourceLabel: String?) {
    val colors = Ls.colors
    val msgSize = if (Ls.metrics.isTv) 17.sp else 14.sp
    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.Bottom) {
        LsText(message, Modifier.weight(1f, fill = false), style = Ls.type.body15.copy(fontSize = msgSize, fontWeight = FontWeight.Bold), color = colors.text, maxLines = 2)
        sourceLabel?.let {
            LsText(
                it,
                Modifier.padding(start = 10.dp).clip(RoundedCornerShape(6.dp)).background(colors.onMedia.copy(alpha = 0.08f)).padding(horizontal = 8.dp, vertical = 3.dp),
                style = Ls.type.cardMeta.copy(fontWeight = FontWeight.Bold), color = colors.soft, maxLines = 1,
            )
        }
    }
}

@Composable
private fun CinemaStatusButtons(canChooseSource: Boolean, onChooseSource: () -> Unit, onCancel: () -> Unit, cancelFocus: FocusRequester?) {
    Row(Modifier.fillMaxWidth().padding(top = 6.dp), horizontalArrangement = Arrangement.spacedBy(8.dp, Alignment.End)) {
        if (canChooseSource) LsButton(tx("Choisir moi-même", "Choose source"), onChooseSource, kind = LsButtonKind.Primary, size = LsButtonSize.Small)
        LsButton(Strings.current.cancel, onCancel, kind = LsButtonKind.Ghost, size = LsButtonSize.Small, focusRequester = cancelFocus)
    }
}

/** Barre de 4 segments animée (`.lp-steps`) : Sources → Connexion → Tampon → Lecture. */
@Composable
private fun CinemaLoadingSteps(step: Int) {
    val labels = listOf(tx("Sources", "Sources"), tx("Connexion", "Connecting"), tx("Tampon", "Buffering"), tx("Lecture", "Playback"))
    val animate = !Ls.perf.reducedMotion && !Ls.perf.lite
    val shine = if (animate) rememberInfiniteTransition(label = "seg").animateFloat(-1f, 1f, infiniteRepeatable(tween(1400, easing = LinearEasing)), label = "segX") else null
    Row(Modifier.fillMaxWidth().padding(top = 2.dp), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
        labels.forEachIndexed { i, label -> CinemaStepSegment(Modifier.weight(1f), label, i, step, shine?.value ?: 0f) }
    }
}

@Composable
private fun CinemaStepSegment(modifier: Modifier, label: String, index: Int, step: Int, shineX: Float) {
    val colors = Ls.colors
    val accent = colors.accent
    val track = colors.onMedia.copy(alpha = 0.16f)
    val labelSize = if (Ls.metrics.isTv) 14.sp else 12.sp
    val labelColor = when {
        index < step -> colors.soft
        index == step -> colors.text
        else -> colors.dim
    }
    Column(modifier, verticalArrangement = Arrangement.spacedBy(6.dp)) {
        Box(
            Modifier.fillMaxWidth().height(5.dp).clip(RoundedCornerShape(50)).drawBehind {
                when {
                    index < step -> drawRect(accent)
                    index == step -> {
                        drawRect(accent.copy(alpha = 0.3f))
                        val x = shineX * size.width
                        drawRect(Brush.horizontalGradient(listOf(Color.Transparent, accent, Color.Transparent), startX = x, endX = x + size.width))
                    }
                    else -> drawRect(track)
                }
            },
        )
        LsText(label, style = Ls.type.contLeft.copy(fontWeight = FontWeight.Bold, fontSize = labelSize), color = labelColor, maxLines = 1)
    }
}
