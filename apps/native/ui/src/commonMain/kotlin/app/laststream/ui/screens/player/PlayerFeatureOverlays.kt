package app.laststream.ui.screens.player

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.laststream.core.i18n.PlayerTexts
import app.laststream.core.model.CastMember
import app.laststream.core.model.Episode
import app.laststream.core.model.SkipSegment
import app.laststream.ui.screens.detail.tx
import app.laststream.ui.design.Ls
import app.laststream.ui.design.LsButton
import app.laststream.ui.design.LsButtonKind
import app.laststream.ui.design.LsButtonSize
import app.laststream.ui.design.LsImage
import app.laststream.ui.design.LsMotion
import app.laststream.ui.design.LsEasing
import app.laststream.ui.design.LsText
import app.laststream.ui.design.lsClickable
import app.laststream.ui.design.rememberLsInteraction
import app.laststream.ui.design.ring
import app.laststream.ui.design.LsRings

/**
 * Bouton « Passer l'intro » (`.lp-skip`) : en bas à droite, verre sombre ; survol ou sélection = plein clair, ×1,04. À la
 * télécommande il prend la sélection en apparaissant : OK le déclenche.
 */
@Composable
internal fun SkipButton(segment: SkipSegment, onSkip: () -> Unit, onFocus: (Boolean) -> Unit, modifier: Modifier = Modifier, grabFocus: Boolean = false) {
    val colors = Ls.colors
    val reduced = Ls.perf.reducedMotion
    val i = rememberLsInteraction()
    val lit = i.state.hoverVisible || i.state.ringVisible
    val bg by animateColorAsState(if (lit) colors.text else colors.bg.copy(alpha = 0.82f), LsMotion.tween(150, LsEasing.Standard, reduced = reduced), label = "skipBg")
    val scale by animateFloatAsState(if (lit) 1.04f else 1f, LsMotion.tween(150, LsEasing.Standard, reduced = reduced), label = "skipScale")
    val focus = androidx.compose.runtime.remember { FocusRequester() }
    var focused by androidx.compose.runtime.remember { androidx.compose.runtime.mutableStateOf(false) }
    LaunchedEffect(segment.kind, segment.startSec, grabFocus) { if (grabFocus) runCatching { focus.requestFocus() } }
    // Retiré alors qu'il avait la sélection : l'écran la reprend (sinon plus aucune touche n'arrive au lecteur).
    androidx.compose.runtime.DisposableEffect(Unit) { onDispose { if (focused) onFocus(false) } }
    Box(
        modifier
            .graphicsLayer { scaleX = scale; scaleY = scale }
            .clip(RoundedCornerShape(12.dp))
            .background(bg)
            .border(1.dp, colors.onMedia.copy(alpha = 0.4f), RoundedCornerShape(12.dp))
            .onFocusChanged { focused = it.isFocused; onFocus(it.isFocused) }
            .lsClickable(i, onSkip, label = SkipLogic.label(segment), focusRequester = focus)
            .heightIn(min = 52.dp)
            .padding(horizontal = 22.dp, vertical = 14.dp),
        contentAlignment = Alignment.Center,
    ) {
        LsText(SkipLogic.label(segment), style = Ls.type.body15.copy(fontSize = 16.sp, fontWeight = FontWeight.ExtraBold), color = if (lit) colors.bg else colors.text, maxLines = 1)
    }
}

/** Carte « Épisode suivant » (`.lp-next`) : vignette avec anneau de compte à rebours, titre, Lecture / Regarder le générique. */
@Composable
internal fun NextEpisodeCard(episode: Episode, card: NextCard, late: LateReminder?, onPlay: () -> Unit, onDismiss: () -> Unit, modifier: Modifier = Modifier) {
    val colors = Ls.colors
    val p = PlayerTexts.current
    Row(
        modifier
            .widthIn(max = 580.dp)
            .clip(RoundedCornerShape(16.dp))
            .background(colors.surface.copy(alpha = 0.94f))
            .border(1.dp, colors.line2, RoundedCornerShape(16.dp))
            .padding(12.dp),
        horizontalArrangement = Arrangement.spacedBy(14.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Box(Modifier.width(if (Ls.metrics.isMobile) 140.dp else 240.dp).aspectRatio(16f / 9f).clip(RoundedCornerShape(10.dp)), contentAlignment = Alignment.Center) {
            LsImage(episode.stillUrl, null, Modifier.fillMaxSize())
            if (card.countdown != null) CountdownRing(card.countdown, card.ratio)
        }
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            LsText(late?.kicker ?: app.laststream.core.i18n.Strings.current.nextEpisode, style = Ls.type.eyebrow.copy(fontSize = 12.sp, fontWeight = FontWeight.ExtraBold), color = colors.accent, uppercase = true)
            LsText("${episode.number}. ${episode.title}", style = Ls.type.rowTitle.copy(fontSize = 18.sp), color = colors.text, maxLines = 2)
            if (late != null) LsText(late.note, style = Ls.type.body15.copy(fontSize = 14.sp), color = colors.muted, maxLines = 2)
            Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                LsButton(if (late != null) tx("On continue", "Keep going") else app.laststream.core.i18n.Strings.current.play, onPlay, size = LsButtonSize.Small, icon = app.laststream.ui.design.LsPlayerIcons.Play)
                LsButton(p.watchCredits, onDismiss, kind = LsButtonKind.Ghost, size = LsButtonSize.Small)
            }
        }
    }
}

/** Anneau du compte à rebours (`.lp-ring`) : 52 dp, trait accent de 3 dp, secondes au centre. */
@Composable
private fun CountdownRing(seconds: Int, ratio: Float) {
    val colors = Ls.colors
    val bg = colors.onMedia.copy(alpha = 0.25f)
    val fg = colors.accent
    val sweep by animateFloatAsState(ratio, tween(1000), label = "ring")
    Box(
        Modifier.size(52.dp).clip(CircleShape).background(colors.bg.copy(alpha = 0.72f)).drawBehind { ring(bg, fg, sweep) },
        contentAlignment = Alignment.Center,
    ) {
        LsText(seconds.toString(), style = Ls.type.body15.copy(fontSize = 16.sp, fontWeight = FontWeight.ExtraBold), color = colors.text)
    }
}

private fun DrawScope.ring(bg: Color, fg: Color, sweep: Float) {
    val w = 3.dp.toPx()
    val inset = w / 2
    val arcSize = Size(size.width - w, size.height - w)
    drawArc(bg, 0f, 360f, false, Offset(inset, inset), arcSize, style = Stroke(w))
    drawArc(fg, -90f, 360f * sweep, false, Offset(inset, inset), arcSize, style = Stroke(w, cap = StrokeCap.Round))
}

/**
 * Sous-titres karaoké : la réplique, mots déjà dits en accent, mot en cours en clair, la suite en atténué ; la traduction
 * (seconde langue au même instant) en plus petit dessous.
 */
@Composable
internal fun KaraokeOverlay(line: KaraokeLine?, modifier: Modifier = Modifier) {
    val colors = Ls.colors
    AnimatedVisibility(line != null, modifier, enter = fadeIn(tween(150)), exit = fadeOut(tween(150))) {
        val l = line ?: return@AnimatedVisibility
        Column(
            Modifier.clip(RoundedCornerShape(10.dp)).background(colors.shade.copy(alpha = 0.55f)).padding(horizontal = 18.dp, vertical = 10.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            androidx.compose.foundation.text.BasicText(
                karaokeText(l, said = colors.accent, current = colors.text, later = colors.text.copy(alpha = 0.55f)),
                style = Ls.type.heroTitle.copy(fontSize = if (Ls.metrics.isTv) 34.sp else 26.sp, letterSpacing = 0.sp, textAlign = TextAlign.Center, fontWeight = FontWeight.Bold),
            )
            if (l.translation != null) {
                LsText(l.translation, Modifier.padding(top = 4.dp), style = Ls.type.body15.copy(fontSize = 17.sp, textAlign = TextAlign.Center), color = colors.soft, maxLines = 2)
            }
        }
    }
}

/** Réplique karaoké colorée mot à mot : dits, en cours (à plus d'un tiers), à venir. */
internal fun karaokeText(l: KaraokeLine, said: Color, current: Color, later: Color) = buildAnnotatedString {
    l.words.forEachIndexed { idx, w ->
        val color = when {
            idx < l.lit -> said
            idx == l.lit && l.partial > 0.3f -> current
            else -> later
        }
        withStyle(SpanStyle(color = color)) { append(w) }
        if (idx < l.words.lastIndex) append(' ')
    }
}

/** « Qui est à l'écran » en pause : les premiers rôles du casting (photo ronde, nom, personnage), cliquables vers leur fiche. */
@Composable
internal fun PauseCast(
    cast: List<CastMember>,
    modifier: Modifier = Modifier,
    facesCount: Int = 0,
    onPerson: (String) -> Unit = {},
    onOpenWho: (() -> Unit)? = null,
) {
    val colors = Ls.colors
    val p = PlayerTexts.current
    Column(modifier.padding(end = 48.dp, bottom = 140.dp), horizontalAlignment = Alignment.End, verticalArrangement = Arrangement.spacedBy(10.dp)) {
        Row(horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
            val head = if (facesCount > 0) "${p.whoOnScreen} · ${p.whoFacesFound.replace("{n}", facesCount.toString())}" else p.whoOnScreen
            LsText(head, style = Ls.type.eyebrow.copy(fontWeight = FontWeight.ExtraBold), color = colors.accent, uppercase = true)
            if (onOpenWho != null) LsButton(p.whoAskAi, onOpenWho, kind = LsButtonKind.Ghost, size = LsButtonSize.Small)
        }
        Row(horizontalArrangement = Arrangement.spacedBy(14.dp)) {
            cast.take(if (Ls.metrics.isMobile) 3 else 5).forEach { member ->
                CastChip(member, onClick = { onPerson(member.id) })
            }
        }
    }
}

@Composable
internal fun CastChip(member: CastMember, modifier: Modifier = Modifier, onClick: (() -> Unit)? = null) {
    val colors = Ls.colors
    val interaction = rememberLsInteraction()
    val ringStyle = LsRings.control()
    val interactive = if (onClick != null) {
        modifier
            .ring(ringStyle, 14.dp) { if (interaction.state.ringVisible) 1f else 0f }
            .clip(RoundedCornerShape(14.dp))
            .lsClickable(interaction, onClick, label = member.name)
            .padding(6.dp)
    } else {
        modifier
    }
    Column(interactive.width(92.dp), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(6.dp)) {
        LsImage(member.photoUrl, member.name, Modifier.size(72.dp).clip(CircleShape))
        LsText(member.name, style = Ls.type.cardTitle.copy(fontSize = 13.sp, textAlign = TextAlign.Center), color = colors.text, maxLines = 2)
        member.character?.let { LsText(it, style = Ls.type.cardMeta.copy(fontSize = 12.sp, textAlign = TextAlign.Center), color = colors.dim, maxLines = 1) }
    }
}

/** Repères sur la barre de lecture (`.lp-marks` dans `player-ui.css`) : fins traits au-dessus de la piste, encoches de scènes. */
internal fun DrawScope.drawSeekMarks(marks: List<SeekMark>, top: Float, h: Float, segment: Color, notch: Color) {
    val barH = 3.dp.toPx()
    val barTop = (top - 7.dp.toPx()).coerceAtLeast(0f)
    val barRadius = androidx.compose.ui.geometry.CornerRadius(barH / 2f)
    for (m in marks) {
        val kind = m.kind
        if (kind != null) {
            val w = (size.width * (m.to - m.from)).coerceAtLeast(4.dp.toPx())
            val color = when (kind) {
                app.laststream.core.model.SkipKind.Credits, app.laststream.core.model.SkipKind.PostCredits -> segment.copy(alpha = 0.40f)
                else -> segment.copy(alpha = 0.70f)
            }
            drawRoundRect(color, Offset(size.width * m.from, barTop), Size(w, barH), barRadius)
        } else {
            val w = 2.dp.toPx()
            drawRect(notch, Offset(size.width * m.from - w / 2, top), Size(w, h))
        }
    }
}

/** Anneau de sélection des lignes de panneau (comme [PanelOption]). */
@Composable
internal fun Modifier.panelRing(visible: Boolean): Modifier {
    val style = LsRings.control().let { it.copy(offset = -it.width) }
    return ring(style, 14.dp) { if (visible) 1f else 0f }
}
