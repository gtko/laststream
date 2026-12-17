package app.laststream.ui.screens.player

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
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
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.laststream.core.i18n.PlayerTexts
import app.laststream.core.i18n.Strings
import app.laststream.core.model.CastMember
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
import app.laststream.ui.screens.detail.tx

/**
 * Panneau « Qui est à l'écran ? » (parité `apps/web/src/player/whoView.ts`) :
 * - lance la capture + détection locale (0° & 180°, sans aucun masque en pointillés posé sur les visages) ;
 * - permet de naviguer entre les visages repérés (`‹ Visage n sur total ›`) ;
 * - propose « ✦ Demander à l'IA » (`POST /{config}/lt/who-ai`) avec carte riche (photo TMDB, rôle, âge/dates, autre rôle, anecdotes) ;
 * - affiche le casting complet cliquable / navigable à la télécommande (clic → `PersonScreen`).
 */
@Composable
internal fun WhoPanel(ctx: PanelContext, who: WhoController = ctx.extras.who) {
    val p = PlayerTexts.current
    val req = ctx.session.request
    val pos = ctx.state.value.positionSec

    LaunchedEffect(req, ctx.extras.cast, ctx.extras.genres) {
        who.analyze(req, ctx.extras.genres, ctx.extras.cast, pos, force = who.frame == null)
    }

    Column(
        Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(horizontal = 16.dp, vertical = 8.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp),
    ) {
        WhoStatusSection(who)
        if (who.faces.size > 1) {
            WhoFaceNavigator(who.faces, who.selectedFace, onStep = who::stepFace, onSelect = who::selectFace)
        }
        WhoAiSection(
            who = who,
            canCapture = ctx.session.engine.capabilities.frameCapture,
            onAsk = { who.askAi(req, pos, Strings.current.code, ctx.extras.cast) },
            onOpenPerson = ctx.openPerson,
        )
        PanelHeading(p.whoHint)
        WhoCastList(ctx.extras.cast.take(24), animated = who.animated, onOpenPerson = ctx.openPerson)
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
            LsText(label, style = Ls.type.bodySmall.copy(fontWeight = FontWeight.SemiBold), color = colors.text)
        }
        who.frame != null -> LsText(p.whoNoFace, style = Ls.type.bodySmall, color = colors.dim)
    }
}

@Composable
private fun WhoFaceNavigator(
    faces: List<DetectedFace>,
    selected: Int,
    onStep: (Int) -> Unit,
    onSelect: (Int) -> Unit,
) {
    val p = PlayerTexts.current
    val colors = Ls.colors
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Row(
            Modifier.fillMaxWidth(),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.SpaceBetween,
        ) {
            LsButton("‹", { onStep(-1) }, kind = LsButtonKind.Ghost, size = LsButtonSize.Small)
            LsText(
                tx("Visage ${selected + 1} sur ${faces.size}", "Face ${selected + 1} of ${faces.size}"),
                style = Ls.type.cardMeta.copy(fontWeight = FontWeight.SemiBold),
                color = colors.soft,
            )
            LsButton("›", { onStep(1) }, kind = LsButtonKind.Ghost, size = LsButtonSize.Small)
        }
        FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            faces.forEachIndexed { idx, f ->
                val tag = if (f.upsideDown) "#${idx + 1} (${p.whoUpsideDown})" else "#${idx + 1}"
                LsChip(tag, idx == selected, { onSelect(idx) })
            }
        }
    }
}

@Composable
private fun WhoAiSection(
    who: WhoController,
    canCapture: Boolean,
    onAsk: () -> Unit,
    onOpenPerson: (String) -> Unit,
) {
    val p = PlayerTexts.current
    val colors = Ls.colors
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        if (canCapture || who.frame != null || who.aiAnswer != null || who.aiLoading) {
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
            .clip(RoundedCornerShape(16.dp))
            .background(colors.surface.copy(alpha = 0.92f))
            .border(1.dp, colors.line2, RoundedCornerShape(16.dp))
            .padding(14.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        if (answer.intro.isNotBlank()) LsText(answer.intro, style = Ls.type.body15, color = colors.text)
        answer.actor?.let { WhoAiActorHero(it) }
        WhoAiTiles(answer)
        answer.trivia.forEach { line ->
            LsText("• $line", style = Ls.type.bodySmall, color = colors.soft)
        }
        answer.actor?.id?.let { id ->
            LsButton(p.whoActorPage, { onOpenPerson(id.toString()) }, kind = LsButtonKind.Primary, size = LsButtonSize.Small)
        }
        if (answer.model.isNotBlank()) {
            LsText(
                p.whoModelNote.replace("{model}", WhoLogic.formatModelName(answer.model)),
                style = Ls.type.cardMeta,
                color = colors.dim,
            )
        }
    }
}

@Composable
private fun WhoAiActorHero(actor: WhoAiActor) {
    val colors = Ls.colors
    val photo = actor.profilePath?.let { "https://image.tmdb.org/t/p/h632$it" }
    Box(
        Modifier
            .fillMaxWidth()
            .height(176.dp)
            .clip(RoundedCornerShape(14.dp))
            .background(colors.surface2),
    ) {
        LsImage(photo, actor.name, Modifier.fillMaxSize())
        Box(
            Modifier
                .fillMaxSize()
                .background(Brush.verticalGradient(listOf(Color.Transparent, colors.shade.copy(alpha = 0.86f)))),
        )
        Column(
            Modifier.align(Alignment.BottomStart).padding(12.dp),
            verticalArrangement = Arrangement.spacedBy(2.dp),
        ) {
            LsText(actor.name, style = Ls.type.rowTitle.copy(fontSize = 19.sp, fontWeight = FontWeight.ExtraBold), color = colors.onMedia, maxLines = 2)
            if (actor.note.isNotBlank()) {
                LsText(actor.note, style = Ls.type.cardMeta, color = colors.onMedia.copy(alpha = 0.85f), maxLines = 2)
            }
        }
    }
}

@Composable
private fun WhoAiTiles(answer: WhoAiAnswer) {
    val p = PlayerTexts.current
    val ch = answer.character?.takeIf { it.name.isNotBlank() }
    if (ch != null) {
        WhoAiTile(title = ch.name, subtitle = ch.note, accent = true)
    }
    val other = answer.otherRole
    val life = answer.actor?.let(::formatActorLife)
    if (other != null || life != null) {
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            if (other != null) {
                val title = other.title + (other.year?.let { " ($it)" } ?: "")
                WhoAiTile(title = title, subtitle = p.whoOtherRole, modifier = Modifier.weight(1f))
            }
            if (life != null) {
                WhoAiTile(title = life.first, subtitle = life.second, modifier = Modifier.weight(1f))
            }
        }
    }
}

@Composable
private fun WhoAiTile(title: String, subtitle: String, modifier: Modifier = Modifier, accent: Boolean = false) {
    val colors = Ls.colors
    val bg = if (accent) colors.accent.copy(alpha = 0.22f) else colors.surface2
    val border = if (accent) colors.accent.copy(alpha = 0.45f) else colors.line2
    Column(
        modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(12.dp))
            .background(bg)
            .border(1.dp, border, RoundedCornerShape(12.dp))
            .padding(12.dp),
        verticalArrangement = Arrangement.spacedBy(3.dp),
    ) {
        LsText(title, style = Ls.type.cardTitle.copy(fontWeight = FontWeight.Bold), color = colors.text, maxLines = 2)
        if (subtitle.isNotBlank()) {
            LsText(subtitle, style = Ls.type.cardMeta, color = colors.soft, maxLines = 2)
        }
    }
}

internal fun formatActorLife(actor: WhoAiActor): Pair<String, String>? {
    val born = actor.birthday?.take(4)?.takeIf { it.length == 4 && it.all(Char::isDigit) }
    val died = actor.deathday?.take(4)?.takeIf { it.length == 4 && it.all(Char::isDigit) }
    val age = actor.age
    if (born == null && age == null) return null
    val title = when {
        born != null && died != null -> "$born – $died"
        born != null -> tx("Né en $born", "Born $born")
        else -> "$age ${tx("ans", "y/o")}"
    }
    val sub = when {
        died != null && age != null -> tx("Disparu à $age ans", "Passed at $age")
        born != null && age != null -> tx("$age ans", "$age years old")
        else -> ""
    }
    return title to sub
}

@Composable
private fun WhoCastList(cast: List<CastMember>, animated: Boolean, onOpenPerson: (String) -> Unit) {
    val colors = Ls.colors
    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        cast.forEach { member ->
            val cleanRole = member.character?.let { if (animated) WhoLogic.characterName(it) else it }?.takeIf { it.isNotBlank() }
            Row(
                Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(12.dp))
                    .background(colors.onMedia.copy(alpha = 0.06f))
                    .clickable(role = Role.Button) { onOpenPerson(member.id) }
                    .padding(horizontal = 8.dp, vertical = 6.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                LsImage(member.photoUrl, member.name, Modifier.size(44.dp).clip(CircleShape))
                Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                    LsText(
                        member.name,
                        style = Ls.type.cardTitle.copy(fontSize = 14.sp, fontWeight = FontWeight.SemiBold),
                        color = colors.text,
                        maxLines = 1,
                    )
                    if (cleanRole != null) {
                        LsText(
                            cleanRole,
                            style = Ls.type.cardMeta,
                            color = colors.dim,
                            maxLines = 1,
                        )
                    }
                }
            }
        }
    }
}
