package app.laststream.ui.screens.player

import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.focusGroup
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.laststream.core.i18n.WhoStrings
import app.laststream.core.i18n.fill
import app.laststream.core.model.CastMember
import app.laststream.core.model.TitleSummary
import app.laststream.core.model.faces.CastFace
import app.laststream.core.model.faces.FaceMatch
import app.laststream.ui.design.Ls
import app.laststream.ui.design.LsButton
import app.laststream.ui.design.LsButtonKind
import app.laststream.ui.design.LsButtonSize
import app.laststream.ui.design.LsImage
import app.laststream.ui.design.LsText
import app.laststream.ui.design.lsClickable
import app.laststream.ui.design.rememberLsInteraction

/** Fond du panneau (`.lp-who-side`). */
private val SideBg = Color(0xE60C0C10)

/** Ce que le panneau de « Qui est à l'écran ? » sait faire autour de lui. */
internal class WhoActions(
    val filmography: suspend (String) -> List<TitleSummary>,
    val openTitle: (TitleSummary) -> Unit,
    val wholeCast: () -> Unit,
    val close: () -> Unit,
)

/**
 * Panneau de gauche (`.lp-who-side`) : état de l'analyse, visage choisi (portrait, nom, rôle, ressemblance qui monte),
 * acteurs qui lui ressemblent, filmographie, « Voir tout le casting », « Fermer » et la note de confidentialité.
 * Navigable à la télécommande (focus à l'ouverture sur le premier bouton).
 */
@Composable
internal fun WhoSide(who: WhoController, cast: List<CastMember>, actions: WhoActions, focus: FocusRequester, modifier: Modifier = Modifier) {
    val s = WhoStrings.current
    val colors = Ls.colors
    Column(
        modifier.padding(start = 16.dp, top = 76.dp, bottom = 112.dp).width(320.dp).fillMaxHeight()
            .clip(RoundedCornerShape(18.dp)).background(SideBg)
            .verticalScroll(rememberScrollState()).padding(16.dp).focusGroup(),
        verticalArrangement = Arrangement.spacedBy(14.dp),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            if (who.working) WhoSpin()
            LsText(who.status, style = Ls.type.cardTitle, color = colors.onMedia.copy(alpha = 0.85f))
        }
        val a = who.analysis
        val m = a?.matches?.getOrNull(who.selected)
        if (a != null && a.matches.size > 1) FaceNav(who, a.matches.size, s)
        if (m != null) FaceCard(who, m, s, actions)
        if (WhoLogic.showsCast(who.animated, a)) AnimatedCast(WhoLogic.animatedCast(cast, a))
        FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            LsButton(s.wholeCast, actions.wholeCast, kind = LsButtonKind.Primary, size = LsButtonSize.Small, focusRequester = focus)
            LsButton(s.close, actions.close, kind = LsButtonKind.Ghost, size = LsButtonSize.Small)
        }
        PanelOption(s.autoOnPause, if (who.auto) "✓" else null, who.auto, { who.toggleAuto() })
        LsText(s.privacy, style = Ls.type.cardMeta.copy(fontSize = 11.sp), color = colors.onMedia.copy(alpha = 0.5f))
    }
}

/** Visage précédent / suivant (`.lp-who-nav`). */
@Composable
private fun FaceNav(who: WhoController, count: Int, s: WhoStrings) {
    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.SpaceBetween) {
        LsButton("‹", { who.move(-1) }, kind = LsButtonKind.Ghost, size = LsButtonSize.Small, contentDescription = s.previous)
        LsText("${who.selected + 1} / $count", style = Ls.type.cardMeta, color = Ls.colors.onMedia.copy(alpha = 0.7f))
        LsButton("›", { who.move(1) }, kind = LsButtonKind.Ghost, size = LsButtonSize.Small, contentDescription = s.next)
    }
}

/** Visage choisi (`.lp-who-card`) : portrait qui apparaît, nom, rôle, ressemblance comptée de 0 à son score. */
@Composable
private fun FaceCard(who: WhoController, m: FaceMatch, s: WhoStrings, actions: WhoActions) {
    val colors = Ls.colors
    val person = m.person
    val reveal = remember(m) { Animatable(0f) }
    LaunchedEffect(m) { reveal.animateTo(1f, tween(1400)) }
    Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
        LsImage(
            person?.photo, person?.name,
            Modifier.size(112.dp, 140.dp).graphicsLayer { val k = (reveal.value * 2.5f).coerceAtMost(1f); alpha = k; scaleX = 0.7f + 0.3f * k; scaleY = 0.7f + 0.3f * k }
                .clip(RoundedCornerShape(14.dp)),
        )
        LsText(person?.name ?: if (m.profile) s.profile else s.unknown, style = Ls.type.rowTitle.copy(fontWeight = FontWeight.ExtraBold), color = colors.onMedia)
        person?.role?.takeIf { it.isNotEmpty() }?.let { LsText(it, style = Ls.type.body15.copy(fontSize = 14.sp), color = colors.onMedia.copy(alpha = 0.75f)) }
        if (person != null) {
            val pct = (m.likeness * reveal.value).toInt()
            LsText(fill(s.likeness, "pct" to pct), style = Ls.type.cardMeta.copy(fontSize = 12.sp), color = colors.onMedia.copy(alpha = 0.55f))
        }
    }
    val others = m.candidates.filter { it.person.id != person?.id }
    if (others.isNotEmpty()) {
        LsText(if (person != null) s.notThisOne else s.maybe, style = Ls.type.cardMeta, color = colors.onMedia.copy(alpha = 0.7f))
        Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
            others.forEach { c -> PersonRow(c.person, "${c.likeness} %") { who.choose(who.selected, c.person) } }
        }
    }
    if (person != null) Filmography(person, s, actions)
}

/** Ligne d'acteur ou d'œuvre (`.lp-who-cand`, `.lp-who-work`). */
@Composable
private fun PersonRow(person: CastFace, trailing: String?, onClick: () -> Unit) =
    WhoRow(person.photo, person.name, person.role, trailing, onClick)

@Composable
private fun WhoRow(image: String?, name: String, sub: String?, trailing: String?, onClick: () -> Unit) {
    val colors = Ls.colors
    val i = rememberLsInteraction()
    val lit = i.state.hoverVisible || i.state.ringVisible
    Row(
        Modifier.fillMaxWidth().panelRing(i.state.ringVisible).clip(RoundedCornerShape(12.dp))
            .background(colors.onMedia.copy(alpha = if (lit) 0.14f else 0.07f))
            .lsClickable(i, onClick, label = name).padding(start = 6.dp, top = 6.dp, bottom = 6.dp, end = 10.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        LsImage(image, name, Modifier.size(40.dp, 50.dp).clip(RoundedCornerShape(8.dp)))
        Column(Modifier.weight(1f)) {
            LsText(name, style = Ls.type.cardTitle, color = colors.onMedia, maxLines = 1)
            if (!sub.isNullOrEmpty()) LsText(sub, style = Ls.type.cardMeta.copy(fontSize = 12.sp), color = colors.onMedia.copy(alpha = 0.6f), maxLines = 1)
        }
        if (trailing != null) LsText(trailing, style = Ls.type.cardTitle.copy(fontSize = 13.sp, fontWeight = FontWeight.Bold), color = colors.accent)
    }
}

/** Filmographie de l'acteur reconnu (`.lp-who-filmo`) : ses titres les plus connus ; un titre ouvre sa fiche. */
@Composable
private fun Filmography(person: CastFace, s: WhoStrings, actions: WhoActions) {
    val works by produceState(emptyList<TitleSummary>(), person.id) {
        value = runCatching { actions.filmography(person.id) }.getOrDefault(emptyList()).take(MAX_WORKS)
    }
    if (works.isEmpty()) return
    LsText(s.filmography, style = Ls.type.cardTitle.copy(fontWeight = FontWeight.Bold), color = Ls.colors.onMedia)
    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        works.forEach { t -> WhoRow(t.posterUrl, t.title, t.year?.toString(), null) { actions.openTitle(t) } }
    }
}

/** Dessin animé sans personnage reconnu : personnages et voix du casting. */
@Composable
private fun AnimatedCast(cast: List<CastMember>) {
    FlowRow(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        cast.take(MAX_WORKS * 2).forEach { CastChip(it) }
    }
}

private const val MAX_WORKS = 6
