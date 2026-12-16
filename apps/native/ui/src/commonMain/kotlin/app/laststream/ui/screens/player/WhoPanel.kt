package app.laststream.ui.screens.player

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.laststream.core.i18n.PlayerTexts
import app.laststream.core.i18n.Strings
import app.laststream.core.model.DetectedFace
import app.laststream.core.model.WhoAiActor
import app.laststream.core.model.WhoAiAnswer
import app.laststream.core.model.WhoLogic
import app.laststream.ui.design.Ls
import app.laststream.ui.design.LsButton
import app.laststream.ui.design.LsButtonKind
import app.laststream.ui.design.LsButtonSize
import app.laststream.ui.design.LsChip
import app.laststream.ui.design.LsImage
import app.laststream.ui.design.LsText

/**
 * Panneau « Qui est à l'écran ? » :
 * - lance la capture + détection locale (0° & 180°, sans aucun masque en pointillés posé sur les visages) ;
 * - propose « Demander à l'IA » (`/lt/who-ai`) avec affichage structuré (`intro`, acteur, personnage, autre rôle, trivia) ;
 * - affiche le casting cliquable / navigable à la télécommande (clic → `PersonScreen`).
 */
@Composable
internal fun WhoPanel(ctx: PanelContext) {
    val p = PlayerTexts.current
    val who = ctx.extras.who
    val req = ctx.session.request
    val pos = ctx.state.value.positionSec

    LaunchedEffect(req, ctx.extras.cast, ctx.extras.genres) {
        who.analyze(req, ctx.extras.genres, ctx.extras.cast, pos)
    }

    Column(
        Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(horizontal = 16.dp, vertical = 8.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp),
    ) {
        WhoStatusSection(who)
        if (who.faces.size > 1) WhoFaceSelector(who.faces, who.selectedFace, who::selectFace)
        WhoAiSection(who, onAsk = { who.askAi(req, pos, Strings.current.code, ctx.extras.cast) }, onOpenPerson = ctx.openPerson)
        PanelHeading(p.whoHint)
        FlowRow(
            horizontalArrangement = Arrangement.spacedBy(12.dp),
            verticalArrangement = Arrangement.spacedBy(16.dp),
        ) {
            ctx.extras.cast.take(24).forEach { member ->
                CastChip(member, onClick = { ctx.openPerson(member.id) })
            }
        }
        LsText(p.whoPrivacyNote, style = Ls.type.cardMeta, color = Ls.colors.dim)
    }
}

@Composable
private fun WhoStatusSection(who: WhoController) {
    val p = PlayerTexts.current
    val colors = Ls.colors
    when {
        who.scanning -> Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            SpinnerRing(20.dp, 2.5.dp, 900)
            LsText(p.whoScanning, style = Ls.type.body15, color = colors.soft)
        }
        who.animated -> LsText(p.whoAnimated, style = Ls.type.bodySmall, color = colors.soft)
        who.faces.isNotEmpty() -> {
            val upside = who.faces.any { it.upsideDown }
            val label = p.whoFacesFound.replace("{n}", who.faces.size.toString()) +
                if (upside) " · ${p.whoUpsideDown}" else ""
            LsText(label, style = Ls.type.bodySmall, color = colors.soft)
        }
        who.frame != null -> LsText(p.whoNoFace, style = Ls.type.bodySmall, color = colors.dim)
    }
}

@Composable
private fun WhoFaceSelector(faces: List<DetectedFace>, selected: Int, onSelect: (Int) -> Unit) {
    val p = PlayerTexts.current
    FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        faces.forEachIndexed { idx, f ->
            val tag = if (f.upsideDown) "#${idx + 1} (${p.whoUpsideDown})" else "#${idx + 1}"
            LsChip(tag, idx == selected, { onSelect(idx) })
        }
    }
}

@Composable
private fun WhoAiSection(who: WhoController, onAsk: () -> Unit, onOpenPerson: (String) -> Unit) {
    val p = PlayerTexts.current
    val colors = Ls.colors
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        if (who.frame != null || who.aiAnswer != null || who.aiLoading) {
            LsButton(
                text = if (who.aiLoading) p.whoAiLoading else p.whoAskAi,
                onClick = onAsk,
                enabled = !who.aiLoading,
                size = LsButtonSize.Small,
            )
            LsText(p.whoAskAiNote, style = Ls.type.cardMeta, color = colors.dim)
        }
        who.aiError?.let { err ->
            LsText(err, style = Ls.type.bodySmall, color = colors.accent)
        }
        who.aiAnswer?.let { answer ->
            WhoAiAnswerCard(answer, onOpenPerson)
        }
    }
}

@Composable
private fun WhoAiAnswerCard(answer: WhoAiAnswer, onOpenPerson: (String) -> Unit) {
    val p = PlayerTexts.current
    val colors = Ls.colors
    Column(
        Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(14.dp))
            .background(colors.surface.copy(alpha = 0.85f))
            .border(1.dp, colors.line2, RoundedCornerShape(14.dp))
            .padding(14.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        if (answer.intro.isNotBlank()) LsText(answer.intro, style = Ls.type.body15, color = colors.text)
        answer.actor?.let { WhoAiActorRow(it) }
        WhoAiDetails(answer)
        answer.actor?.id?.let { id ->
            LsButton(p.whoActorPage, { onOpenPerson(id.toString()) }, kind = LsButtonKind.Ghost, size = LsButtonSize.Small)
        }
        if (answer.model.isNotBlank()) {
            LsText(p.whoModelNote.replace("{model}", WhoLogic.formatModelName(answer.model)), style = Ls.type.cardMeta, color = colors.dim)
        }
    }
}

@Composable
private fun WhoAiActorRow(actor: WhoAiActor) {
    val colors = Ls.colors
    Row(horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
        val photo = actor.profilePath?.let { "https://image.tmdb.org/t/p/h632$it" }
        LsImage(photo, actor.name, Modifier.size(60.dp).clip(CircleShape))
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            LsText(actor.name, style = Ls.type.rowTitle.copy(fontSize = 17.sp), color = colors.text, maxLines = 2)
            if (actor.note.isNotBlank()) LsText(actor.note, style = Ls.type.cardMeta, color = colors.soft, maxLines = 2)
            actorMeta(actor)?.let { LsText(it, style = Ls.type.cardMeta, color = colors.dim) }
        }
    }
}

private fun actorMeta(actor: WhoAiActor): String? {
    val age = actor.age ?: return null
    val years = listOfNotNull(actor.birthday?.take(4), actor.deathday?.take(4)).joinToString(" – ")
    return listOf(years, "$age ans").filter { it.isNotBlank() }.joinToString(" · ").ifBlank { null }
}

@Composable
private fun WhoAiDetails(answer: WhoAiAnswer) {
    val p = PlayerTexts.current
    val colors = Ls.colors
    val ch = answer.character?.takeIf { it.name.isNotBlank() }
    if (ch != null) {
        Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
            LsText(ch.name, style = Ls.type.cardTitle.copy(fontWeight = FontWeight.Bold), color = colors.text)
            if (ch.note.isNotBlank()) LsText(ch.note, style = Ls.type.cardMeta, color = colors.soft)
        }
    }
    answer.otherRole?.let { other ->
        val title = other.title + (other.year?.let { " ($it)" } ?: "")
        LsText("${p.whoOtherRole} : $title", style = Ls.type.cardMeta, color = colors.soft)
    }
    answer.trivia.forEach { line ->
        LsText("• $line", style = Ls.type.bodySmall, color = colors.soft)
    }
}
