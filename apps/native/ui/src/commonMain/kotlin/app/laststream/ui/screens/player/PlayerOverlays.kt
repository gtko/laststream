package app.laststream.ui.screens.player

import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.focusGroup
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.State
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import app.laststream.core.i18n.Strings
import app.laststream.core.model.StreamSource
import app.laststream.player.PlayerState
import app.laststream.player.Track
import app.laststream.player.TrackKind
import app.laststream.ui.design.Ls
import app.laststream.ui.design.LsButton
import app.laststream.ui.design.LsButtonKind
import app.laststream.ui.design.LsChip
import app.laststream.ui.design.LsIcon
import app.laststream.ui.design.LsIcons
import app.laststream.ui.design.LsImage
import app.laststream.ui.design.LsPlayerIcons
import app.laststream.ui.design.LsRoundButton
import app.laststream.ui.design.LsText
import app.laststream.ui.design.TitleLogo
import app.laststream.ui.design.lsClickable
import app.laststream.ui.design.rememberLsInteraction
import app.laststream.ui.design.ring
import app.laststream.ui.design.LsRings
import app.laststream.ui.screens.detail.tx

/** Logo du titre ou, à défaut, son nom en Sora 800. */
@Composable
internal fun PlayerTitleArt(logoUrl: String?, title: String, maxHeight: androidx.compose.ui.unit.Dp, maxWidth: androidx.compose.ui.unit.Dp, textSize: Float) {
    if (logoUrl != null) TitleLogo(logoUrl, title, maxHeight = maxHeight, maxWidth = maxWidth)
    else LsText(title, style = Ls.type.heroTitle.copy(fontSize = textSize.sp, lineHeight = 1.05.em), color = Ls.colors.text)
}

/** Anneau qui tourne (`.lp-lring`, `.lp-bspin`) : rotation lue au dessin, sans recomposition. */
@Composable
internal fun SpinnerRing(size: androidx.compose.ui.unit.Dp, stroke: androidx.compose.ui.unit.Dp, periodMs: Int, modifier: Modifier = Modifier, sweep: Float = 90f) {
    val colors = Ls.colors
    val track = colors.onMedia.copy(alpha = 0.16f)
    val accent = colors.accent
    val angle = if (Ls.perf.reducedMotion) null else rememberInfiniteTransition(label = "spin").animateFloat(0f, 360f, infiniteRepeatable(tween(periodMs, easing = LinearEasing), RepeatMode.Restart), label = "spinA")
    Box(
        modifier.size(size).graphicsLayer { rotationZ = angle?.value ?: 0f }.drawBehind {
            val w = stroke.toPx()
            val inset = w / 2
            val s = androidx.compose.ui.geometry.Size(this.size.width - w, this.size.height - w)
            drawArc(track, 0f, 360f, false, Offset(inset, inset), s, style = Stroke(w))
            drawArc(accent, -90f, sweep, false, Offset(inset, inset), s, style = Stroke(w, cap = StrokeCap.Round))
        },
    )
}

/**
 * Écran de préparation façon web (`.lp-loading`) : fond du titre assombri et vignette, logo et épisode au centre, carte en
 * verre avec l'anneau, le message, la source et les étapes (sources, connexion, mémoire tampon, lecture).
 */
@Composable
internal fun LoadingView(
    backdropUrl: String?,
    logoUrl: String?,
    title: String,
    episodeLine: String?,
    step: Int,
    message: String,
    sourceLabel: String?,
    onCancel: () -> Unit,
    cancelFocus: FocusRequester? = null,
) {
    val colors = Ls.colors
    val metrics = Ls.metrics
    val type = Ls.type
    Box(Modifier.fillMaxSize().background(colors.bg)) {
        LsImage(backdropUrl, null, Modifier.fillMaxSize())
        Box(Modifier.fillMaxSize().background(colors.shade.copy(alpha = 0.6f)))
        Box(Modifier.fillMaxSize().background(Brush.radialGradient(listOf(colors.bg.copy(alpha = 0.35f), colors.bg.copy(alpha = 0.9f)), radius = 1400f)))
        Column(
            Modifier.align(Alignment.Center).padding(24.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(18.dp),
        ) {
            Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(10.dp)) {
                PlayerTitleArt(logoUrl, title, 84.dp, 420.dp, 26f)
                if (episodeLine != null) LsText(episodeLine, style = type.rowTitle.copy(fontSize = if (metrics.isTv) 22.sp else 17.sp), color = colors.soft, maxLines = 1)
            }
            Column(
                Modifier
                    .widthIn(max = 440.dp)
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(22.dp))
                    .background(colors.bg.copy(alpha = 0.78f))
                    .border(1.dp, colors.onMedia.copy(alpha = 0.1f), RoundedCornerShape(22.dp))
                    .focusGroup()
                    .padding(start = 26.dp, end = 26.dp, top = 22.dp, bottom = 20.dp),
                verticalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                SpinnerRing(72.dp, 4.dp, 1400, Modifier.align(Alignment.CenterHorizontally).padding(bottom = 6.dp))
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.Bottom) {
                    LsText(message, Modifier.weight(1f, fill = false), style = type.body15.copy(fontSize = if (metrics.isTv) 17.sp else 14.sp, fontWeight = FontWeight.Bold), color = colors.text, maxLines = 2)
                    if (sourceLabel != null) LsText(sourceLabel, Modifier.padding(start = 12.dp), style = type.cardMeta.copy(fontWeight = FontWeight.Bold), color = colors.dim, maxLines = 1)
                }
                LoadingSteps(step)
                LsButton(Strings.current.cancel, onCancel, Modifier.align(Alignment.End).padding(top = 6.dp), kind = LsButtonKind.Ghost, focusRequester = cancelFocus)
            }
        }
    }
}

/** Étapes de préparation (`.lp-steps`) : un segment par étape, faite = accent, en cours = reflet qui avance. */
@Composable
private fun LoadingSteps(step: Int) {
    val colors = Ls.colors
    val labels = listOf(tx("Sources", "Sources"), tx("Connexion", "Connecting"), tx("Mémoire tampon", "Buffering"), tx("Lecture", "Playback"))
    val shine = if (Ls.perf.reducedMotion || Ls.perf.lite) null else rememberInfiniteTransition(label = "seg").animateFloat(-1f, 1f, infiniteRepeatable(tween(1400, easing = LinearEasing)), label = "segX")
    Row(Modifier.fillMaxWidth().padding(top = 2.dp), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
        labels.forEachIndexed { i, label ->
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                val accent = colors.accent
                val track = colors.onMedia.copy(alpha = 0.16f)
                Box(
                    Modifier.fillMaxWidth().height(5.dp).clip(RoundedCornerShape(50)).drawBehind {
                        when {
                            i < step -> drawRect(accent)
                            i == step -> {
                                drawRect(accent.copy(alpha = 0.3f))
                                val x = (shine?.value ?: 0f) * size.width
                                drawRect(Brush.horizontalGradient(listOf(Color.Transparent, accent, Color.Transparent), startX = x, endX = x + size.width))
                            }
                            else -> drawRect(track)
                        }
                    },
                )
                LsText(
                    label, style = Ls.type.contLeft.copy(fontWeight = FontWeight.Bold, fontSize = if (Ls.metrics.isTv) 14.sp else 12.sp),
                    color = when { i < step -> colors.soft; i == step -> colors.text; else -> colors.dim }, maxLines = 2,
                )
            }
        }
    }
}

/** Erreur de lecture (`.lp-error`) : titre, message, Réessayer / Changer de source / Retour. */
@Composable
internal fun ErrorView(message: String, canChooseSource: Boolean, onRetry: () -> Unit, onSources: () -> Unit, onBack: () -> Unit, retryFocus: FocusRequester) {
    val colors = Ls.colors
    Box(Modifier.fillMaxSize().background(colors.shade.copy(alpha = 0.86f)).padding(24.dp), contentAlignment = Alignment.Center) {
        Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(12.dp)) {
            LsText(Strings.current.cannotPlay, style = Ls.type.dialogTitle, color = colors.text)
            LsText(message, Modifier.widthIn(max = 560.dp), style = Ls.type.body15.copy(lineHeight = 1.5.em), color = colors.muted, align = androidx.compose.ui.text.style.TextAlign.Center)
            Row(Modifier.padding(top = 8.dp).focusGroup(), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                LsButton(Strings.current.retry, onRetry, focusRequester = retryFocus)
                if (canChooseSource) LsButton(tx("Changer de source", "Change source"), onSources, kind = LsButtonKind.Ghost)
                LsButton(Strings.current.back, onBack, kind = LsButtonKind.Ghost)
            }
        }
    }
}

/** Écran de pause (`.lp-pause`) : commandes masquées et vidéo en pause, « Tu regardes », logo, épisode, synopsis. */
@Composable
internal fun PauseOverlay(logoUrl: String?, title: String, episodeLine: String?, synopsis: String?) {
    val colors = Ls.colors
    Box(Modifier.fillMaxSize().background(colors.shade.copy(alpha = 0.82f)).padding(horizontal = 96.dp), contentAlignment = Alignment.CenterStart) {
        Column(Modifier.widthIn(max = 620.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            LsText(tx("Tu regardes", "You’re watching"), style = Ls.type.eyebrow.copy(fontSize = 13.sp, fontWeight = FontWeight.ExtraBold, letterSpacing = 0.08.em), color = colors.muted, uppercase = true)
            PlayerTitleArt(logoUrl, title, 120.dp, 360.dp, 44f)
            if (episodeLine != null) LsText(episodeLine, style = Ls.type.rowTitle, color = colors.text)
            if (!synopsis.isNullOrBlank()) LsText(synopsis, style = Ls.type.body15.copy(fontSize = 17.sp, lineHeight = 1.55.em), color = colors.soft, maxLines = 6)
        }
    }
}

/** Vague « −10 s / +10 s » du double toucher (`.lp-ripple`). [k] : avancée de l'animation (0 → 1). */
@Composable
internal fun BoxScope.SeekRipple(forward: Boolean, k: State<Float>) {
    val colors = Ls.colors
    Box(
        Modifier
            .align(if (forward) Alignment.CenterEnd else Alignment.CenterStart)
            .padding(horizontal = 64.dp)
            .size(120.dp)
            .graphicsLayer {
                val v = k.value
                alpha = (0.9f * (1f - v)).coerceAtLeast(0f)
                val s = 0.6f + 0.6f * v
                scaleX = s
                scaleY = s
            }
            .clip(RoundedCornerShape(50))
            .background(colors.onMedia.copy(alpha = 0.18f)),
        contentAlignment = Alignment.Center,
    ) {
        LsText(if (forward) "+10 s" else "−10 s", style = Ls.type.body15.copy(fontWeight = FontWeight.ExtraBold), color = colors.text)
    }
}

/** Panneaux du lecteur (`.lp-panel`) : glissent depuis la droite, verre sombre, la vidéo reste visible. */
enum class PlayerPanel { None, Tracks, Speed, Sources, Episodes, Subtitles, Chapters, Dialog, Who, Recap, Mark }

@Composable
internal fun SidePanel(title: String, subtitle: String?, wide: Boolean, onClose: () -> Unit, content: @Composable () -> Unit) {
    val colors = Ls.colors
    Column(
        Modifier
            .fillMaxHeight()
            .width(if (wide) 780.dp else 460.dp)
            .background(Color(0xF2110F18))
            .drawBehind { drawLine(colors.onMedia.copy(alpha = 0.1f), Offset(0f, 0f), Offset(0f, size.height), 1.dp.toPx()) }
            .focusGroup(),
    ) {
        Row(Modifier.fillMaxWidth().padding(start = 26.dp, end = 20.dp, top = 20.dp, bottom = 10.dp), verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f)) {
                LsText(title, style = Ls.type.rowTitle.copy(fontSize = 22.sp), color = colors.text, maxLines = 1)
                if (subtitle != null) LsText(subtitle, style = Ls.type.cardMeta.copy(fontWeight = FontWeight.SemiBold), color = colors.dim, maxLines = 1)
            }
            LsRoundButton(LsIcons.Close, onClose, Strings.current.close, size = 44.dp)
        }
        content()
    }
}

/** Option d'un panneau (`.lp-opt`) : 56 dp, choisie = fond clair et coche accent. */
@Composable
internal fun PanelOption(label: String, detail: String?, selected: Boolean, onClick: () -> Unit, focusRequester: FocusRequester? = null) {
    val colors = Ls.colors
    val i = rememberLsInteraction()
    val lit = i.state.hoverVisible || i.state.ringVisible
    val ringStyle = LsRings.control().let { it.copy(offset = -it.width) }
    Row(
        Modifier
            .fillMaxWidth()
            .ring(ringStyle, 14.dp) { if (i.state.ringVisible) 1f else 0f }
            .clip(RoundedCornerShape(14.dp))
            .background(if (lit) colors.onMedia.copy(alpha = 0.1f) else if (selected) colors.onMedia.copy(alpha = 0.08f) else Color.Transparent)
            .lsClickable(i, onClick, label = label, focusRequester = focusRequester)
            .height(56.dp)
            .padding(horizontal = 14.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Column(Modifier.weight(1f)) {
            LsText(label, style = Ls.type.body15.copy(fontSize = 15.5.sp, fontWeight = if (selected) FontWeight.Bold else FontWeight.SemiBold), color = if (selected) colors.text else colors.soft, maxLines = 1)
            if (detail != null) LsText(detail, style = Ls.type.cardMeta.copy(fontSize = 12.5.sp, fontWeight = FontWeight.SemiBold), color = colors.dim, maxLines = 1)
        }
        if (selected) LsIcon(LsPlayerIcons.Check, tint = colors.accent, size = 20.dp)
    }
}

@Composable
internal fun PanelHeading(text: String) {
    LsText(text, Modifier.padding(start = 14.dp, top = 6.dp, bottom = 4.dp), style = Ls.type.eyebrow.copy(fontSize = 12.sp, fontWeight = FontWeight.ExtraBold, letterSpacing = 0.07.em), color = Ls.colors.dim, uppercase = true)
}

/** Nom d'une langue (ISO 639-1/2) dans la langue de l'interface. */
internal fun languageName(code: String?): String? {
    val c = code?.lowercase()?.take(3) ?: return null
    val fr = tx("fr", "en") == "fr"
    val names = mapOf(
        "fr" to ("Français" to "French"), "fre" to ("Français" to "French"), "fra" to ("Français" to "French"),
        "en" to ("Anglais" to "English"), "eng" to ("Anglais" to "English"),
        "es" to ("Espagnol" to "Spanish"), "spa" to ("Espagnol" to "Spanish"),
        "de" to ("Allemand" to "German"), "ger" to ("Allemand" to "German"), "deu" to ("Allemand" to "German"),
        "it" to ("Italien" to "Italian"), "ita" to ("Italien" to "Italian"),
        "ja" to ("Japonais" to "Japanese"), "jpn" to ("Japonais" to "Japanese"),
        "pt" to ("Portugais" to "Portuguese"), "por" to ("Portugais" to "Portuguese"),
        "ko" to ("Coréen" to "Korean"), "kor" to ("Coréen" to "Korean"),
        "nl" to ("Néerlandais" to "Dutch"), "dut" to ("Néerlandais" to "Dutch"), "nld" to ("Néerlandais" to "Dutch"),
        "ar" to ("Arabe" to "Arabic"), "ara" to ("Arabe" to "Arabic"),
        "zh" to ("Chinois" to "Chinese"), "chi" to ("Chinois" to "Chinese"), "zho" to ("Chinois" to "Chinese"),
        "ru" to ("Russe" to "Russian"), "rus" to ("Russe" to "Russian"),
    )
    val n = names[c] ?: names[c.take(2)] ?: return code.uppercase()
    return if (fr) n.first else n.second
}

/** Libellé d'une piste : langue, titre, « forcés », codec. */
internal fun trackLabel(t: Track): Pair<String, String?> {
    val lang = languageName(t.language)
    val main = lang ?: t.title ?: tx("Piste ${t.id}", "Track ${t.id}")
    val detail = listOfNotNull(
        t.title?.takeIf { lang != null && it.isNotBlank() && !it.equals(lang, ignoreCase = true) },
        tx("forcés", "forced").takeIf { t.forced },
        tx("externe", "external").takeIf { t.external },
        t.codec?.uppercase(),
    ).joinToString(" · ").ifBlank { null }
    return main to detail
}

/** Audio et sous-titres (`.lp-cols`) : deux colonnes en large, une sous 700 dp. */
@Composable
internal fun TracksPanel(state: State<PlayerState>, onSelect: (TrackKind, Int?) -> Unit, firstFocus: FocusRequester) {
    val tracks by remember { derivedStateOf { state.value.tracks } }
    val audio = tracks.filter { it.kind == TrackKind.Audio }
    val subs = tracks.filter { it.kind == TrackKind.Subtitle }
    val audioCol = @Composable { m: Modifier ->
        Column(m.verticalScroll(rememberScrollState()).padding(horizontal = 12.dp), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            PanelHeading(Strings.current.audio)
            if (audio.isEmpty()) LsText(tx("Piste unique", "Single track"), Modifier.padding(14.dp), style = Ls.type.body15, color = Ls.colors.dim)
            audio.forEachIndexed { idx, t ->
                val (l, d) = trackLabel(t)
                PanelOption(l, d, t.selected, { onSelect(TrackKind.Audio, t.id) }, if (idx == 0) firstFocus else null)
            }
        }
    }
    val subsCol = @Composable { m: Modifier ->
        Column(m.verticalScroll(rememberScrollState()).padding(horizontal = 12.dp), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            PanelHeading(Strings.current.subtitles)
            PanelOption(tx("Désactivés", "Off"), null, subs.none { it.selected }, { onSelect(TrackKind.Subtitle, null) }, if (audio.isEmpty()) firstFocus else null)
            subs.forEach { t ->
                val (l, d) = trackLabel(t)
                PanelOption(l, d, t.selected, { onSelect(TrackKind.Subtitle, t.id) })
            }
        }
    }
    if (Ls.metrics.isMobile) {
        Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState())) {
            audioCol(Modifier)
            subsCol(Modifier)
        }
    } else {
        Row(Modifier.fillMaxSize().padding(bottom = 18.dp)) {
            audioCol(Modifier.weight(1f))
            Box(Modifier.width(1.dp).fillMaxHeight().background(Ls.colors.line))
            subsCol(Modifier.weight(1.15f))
        }
    }
}

/** Réglages de lecture : vitesse (`.lp-speeds`). */
@Composable
internal fun SpeedPanel(state: State<PlayerState>, onSpeed: (Double) -> Unit) {
    val speed by remember { derivedStateOf { state.value.speed } }
    Column(Modifier.padding(horizontal = 26.dp, vertical = 8.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        PanelHeading(Strings.current.playbackSpeed)
        androidx.compose.foundation.layout.FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            for (v in listOf(0.5, 0.75, 1.0, 1.25, 1.5, 2.0)) {
                val label = (if (v % 1.0 == 0.0) v.toInt().toString() else v.toString()).replace('.', if (tx("fr", "en") == "fr") ',' else '.') + "×"
                LsChip(label, kotlin.math.abs(speed - v) < 0.01, { onSpeed(v) })
            }
        }
    }
}

/** Sources (`.lp-opt`) : la source en cours cochée, la recommandée marquée. */
@Composable
internal fun SourcesPanel(sources: List<StreamSource>, current: StreamSource?, onPick: (StreamSource) -> Unit) {
    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(horizontal = 12.dp, vertical = 4.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
        if (sources.isEmpty()) LsText(Strings.current.noSourceForTitle, Modifier.padding(14.dp), style = Ls.type.body15, color = Ls.colors.dim)
        sources.forEachIndexed { i, s -> SourceRow(s, selected = s.id == current?.id, recommended = i == 0, onClick = { onPick(s) }) }
    }
}
