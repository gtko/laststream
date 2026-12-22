package app.laststream.ui.screens.player

import app.laststream.ui.design.navLeaf
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.hoverable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsHoveredAsState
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
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.laststream.core.i18n.PlayerTexts
import app.laststream.core.i18n.WhoStrings
import app.laststream.core.i18n.Strings
import app.laststream.core.model.CastMember
import app.laststream.core.model.DetectedFace
import app.laststream.core.model.WhoLogic
import app.laststream.core.model.faces.CastFace
import app.laststream.ui.design.Ls
import app.laststream.ui.design.LsChip
import app.laststream.ui.design.LsImage
import app.laststream.ui.design.LsText
import app.laststream.ui.screens.detail.tx

private val AiSparkle = Color(0xFF8AB4FF)
private val PillDarkInk = Color(0xFF111114)

/**
 * Panneau « Qui est à l'écran ? » (parité `whoView.ts` + `player-who.css`) :
 * - lance la capture + détection locale (0° & 180°) avec bobine de portraits pendant le scan ;
 * - permet de naviguer entre les visages repérés (`‹ Visage n sur total ›`) ;
 * - propose « ✦ Demander à l'IA » (`POST /{config}/lt/who-ai`) avec carte riche (photo TMDB, tuiles émeraude, anecdotes) ;
 * - affiche le casting complet en cartes portrait 4:5 (clic → `PersonScreen`).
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
        Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(horizontal = 16.dp, vertical = 10.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp),
    ) {
        WhoStatusSection(who)
        if ((who.scanning || who.aiLoading) && ctx.extras.cast.any { !it.photoUrl.isNullOrBlank() }) {
            WhoScanReel(ctx.extras.cast)
        }
        if (who.faces.size > 1) {
            WhoFaceNavigator(who.faces, who.selectedFace, onStep = who::stepFace, onSelect = who::selectFace)
        }
        WhoAlternatives(who.alternatives, onChoose = who::choose)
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
            SpinnerRing(16.dp, 2.dp, 800)
            LsText(who.status ?: p.whoScanning, style = Ls.type.bodySmall.copy(fontWeight = FontWeight.SemiBold), color = colors.onMedia.copy(alpha = 0.85f))
        }
        who.animated && who.faces.isEmpty() -> LsText(p.whoAnimated, style = Ls.type.bodySmall, color = colors.soft)
        who.faces.isNotEmpty() -> {
            val upside = who.faces.any { it.upsideDown }
            val label = p.whoFacesFound.replace("{n}", who.faces.size.toString()) +
                if (upside) " · ${p.whoUpsideDown}" else ""
            LsText(label, style = Ls.type.bodySmall.copy(fontWeight = FontWeight.SemiBold), color = colors.text)
        }
        who.frame != null -> LsText(p.whoNoFace, style = Ls.type.bodySmall, color = colors.dim)
    }
}

/** « Ce n'est pas la bonne personne ? » : acteurs les plus ressemblants quand le nom n'est pas sûr. */
@Composable
private fun WhoAlternatives(people: List<CastFace>, onChoose: (CastFace) -> Unit) {
    if (people.isEmpty()) return
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        LsText(WhoStrings.current.notThisOne, style = Ls.type.cardMeta.copy(fontWeight = FontWeight.SemiBold), color = Ls.colors.soft)
        FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            people.forEach { person -> LsChip(person.name, false, { onChoose(person) }) }
        }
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
            WhoStepButton("‹") { onStep(-1) }
            LsText(
                tx("Visage ${selected + 1} sur ${faces.size}", "Face ${selected + 1} of ${faces.size}"),
                style = Ls.type.cardMeta.copy(fontSize = 13.sp, fontWeight = FontWeight.SemiBold),
                color = colors.onMedia.copy(alpha = 0.72f),
            )
            WhoStepButton("›") { onStep(1) }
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
private fun WhoStepButton(glyph: String, onClick: () -> Unit) {
    val colors = Ls.colors
    Box(
        Modifier
            .size(32.dp)
            .clip(CircleShape)
            .background(colors.onMedia.copy(alpha = 0.12f))
            .navLeaf()
            .clickable(role = Role.Button, onClick = onClick),
        contentAlignment = Alignment.Center,
    ) {
        LsText(glyph, style = Ls.type.body15.copy(fontSize = 19.sp, fontWeight = FontWeight.SemiBold), color = colors.onMedia)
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
    Column(Modifier.fillMaxWidth().padding(top = 4.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Box(Modifier.fillMaxWidth().height(1.dp).background(colors.onMedia.copy(alpha = 0.10f)))
        if (canCapture || who.frame != null || who.aiAnswer != null || who.aiLoading) {
            Row(
                Modifier
                    .clip(RoundedCornerShape(999.dp))
                    .background(if (who.aiLoading) colors.onMedia.copy(alpha = 0.65f) else colors.onMedia)
                    .navLeaf(!who.aiLoading)
                    .clickable(enabled = !who.aiLoading, role = Role.Button, onClick = onAsk)
                    .padding(horizontal = 14.dp, vertical = 8.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(6.dp),
            ) {
                LsText("✦", style = Ls.type.cardMeta.copy(fontSize = 13.sp, fontWeight = FontWeight.Bold), color = AiSparkle)
                LsText(
                    if (who.aiLoading) p.whoAiLoading else p.whoAskAi,
                    style = Ls.type.cardMeta.copy(fontSize = 13.sp, fontWeight = FontWeight.SemiBold),
                    color = PillDarkInk,
                )
            }
            LsText(p.whoAskAiNote, style = Ls.type.cardMeta.copy(fontSize = 12.sp), color = colors.onMedia.copy(alpha = 0.55f))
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
private fun WhoCastList(cast: List<CastMember>, animated: Boolean, onOpenPerson: (String) -> Unit) {
    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        cast.forEach { member ->
            val cleanRole = member.character?.let { if (animated) WhoLogic.characterName(it) else it }?.takeIf { it.isNotBlank() }
            WhoCastRow(member, cleanRole) { onOpenPerson(member.id) }
        }
    }
}

@Composable
private fun WhoCastRow(member: CastMember, role: String?, onClick: () -> Unit) {
    val colors = Ls.colors
    val interaction = remember { MutableInteractionSource() }
    val hovered by interaction.collectIsHoveredAsState()
    Row(
        Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(12.dp))
            .background(colors.onMedia.copy(alpha = if (hovered) 0.14f else 0.07f))
            .hoverable(interaction)
            .navLeaf()
            .clickable(interactionSource = interaction, indication = null, role = Role.Button, onClick = onClick)
            .padding(start = 6.dp, top = 6.dp, bottom = 6.dp, end = 10.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        if (!member.photoUrl.isNullOrBlank()) {
            LsImage(member.photoUrl, member.name, Modifier.size(40.dp, 50.dp).clip(RoundedCornerShape(8.dp)))
        } else {
            Box(
                Modifier.size(40.dp, 50.dp).clip(RoundedCornerShape(8.dp)).background(colors.onMedia.copy(alpha = 0.08f)),
                contentAlignment = Alignment.Center,
            ) {
                LsText(
                    member.name.firstOrNull()?.uppercase() ?: "?",
                    style = Ls.type.cardTitle.copy(fontSize = 18.sp, fontWeight = FontWeight.Bold, textAlign = TextAlign.Center),
                    color = colors.onMedia.copy(alpha = 0.60f),
                )
            }
        }
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            LsText(
                member.name,
                style = Ls.type.cardTitle.copy(fontSize = 14.sp, fontWeight = FontWeight.Bold),
                color = colors.text,
                maxLines = 1,
            )
            if (role != null) {
                LsText(role, style = Ls.type.cardMeta.copy(fontSize = 12.sp), color = colors.onMedia.copy(alpha = 0.65f), maxLines = 1)
            }
        }
    }
}
