package app.laststream.ui.screens.player

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.input.TextFieldState
import androidx.compose.foundation.text.input.clearText
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import app.laststream.core.i18n.PlayerTexts
import app.laststream.core.model.SkipKind
import app.laststream.ui.design.Ls
import app.laststream.ui.design.LsButton
import app.laststream.ui.design.LsButtonKind
import app.laststream.ui.design.LsButtonSize
import app.laststream.ui.design.LsChip
import app.laststream.ui.design.LsSearchField
import app.laststream.ui.design.LsText
import app.laststream.ui.design.OnScreenKeyboard
import app.laststream.ui.screens.detail.EndTime
import app.laststream.ui.screens.detail.tx

/**
 * Recherche dans les dialogues (touche D) : champ (clavier à l'écran en TV), répliques trouvées avec leur instant ; un clic y
 * saute, « Caler » aligne le sous-titre sur l'instant présent (la réplique qu'on vient d'entendre).
 */
@Composable
internal fun DialogPanel(ctx: PanelContext) {
    val p = PlayerTexts.current
    val query = remember { TextFieldState() }
    val hits by remember { derivedStateOf { ctx.subs.search(query.text.toString()) } }
    Column(Modifier.fillMaxSize().padding(horizontal = 12.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        LsSearchField(query, Modifier.padding(horizontal = 14.dp), placeholder = p.dialogHint)
        if (Ls.metrics.isTv) {
            OnScreenKeyboard(onChar = { c -> query.edit { append(c) } }, onBackspace = { query.edit { if (length > 0) replace(length - 1, length, "") } }, onClear = { query.clearText() })
        }
        Column(Modifier.weight(1f).verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            when {
                ctx.subs.main == null -> LsText(p.dialogNoSubs, Modifier.padding(14.dp), style = Ls.type.body15, color = Ls.colors.dim)
                hits.isEmpty() && query.text.length >= 2 -> LsText(p.dialogNoResult, Modifier.padding(14.dp), style = Ls.type.body15, color = Ls.colors.dim)
            }
            hits.forEach { h -> DialogRow(h, ctx) }
        }
    }
}

@Composable
private fun DialogRow(h: DialogHit, ctx: PanelContext) {
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
        Box(Modifier.weight(1f)) {
            PanelOption(h.text, listOf(EndTime.clock(h.time), languageName(h.lang)).filterNotNull().joinToString(" · "), false, {
                ctx.session.engine.seek((h.time - 1).coerceAtLeast(0.0))
                ctx.close()
            })
        }
        LsButton(tx("Caler", "Sync"), { ctx.subs.alignTo(h, ctx.state.value.positionSec) }, kind = LsButtonKind.Ghost, size = LsButtonSize.Small, contentDescription = PlayerTexts.current.syncHere)
    }
}

/** Sous-titres en ligne (OpenSubtitles) et synchro : décalage par pas de 0,1 s ou 1 s, vitesse 25 ↔ 23,976 i/s. */
@Composable
internal fun OnlineSubtitlesPanel(ctx: PanelContext) {
    val p = PlayerTexts.current
    val subs = ctx.subs
    val pickFile = rememberSubtitlePicker { subs.useLocal(it) }
    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(horizontal = 12.dp, vertical = 4.dp), verticalArrangement = Arrangement.spacedBy(2.dp)) {
        if (ctx.extras.capabilities.subtitleSync) SyncControls(ctx)
        PanelOption(tx("Importer un fichier…", "Import a file…"), ".srt · .ass · .vtt · .sub", false, pickFile)
        PanelHeading(p.onlineSubtitles)
        if (subs.online.isEmpty()) LsText(p.dialogNoSubs, Modifier.padding(14.dp), style = Ls.type.body15, color = Ls.colors.dim)
        subs.online.forEach { f ->
            val detail = listOfNotNull(f.release.takeIf { it.isNotBlank() }, tx("synchronisé", "synced").takeIf { f.hashMatch }).joinToString(" · ").ifEmpty { null }
            PanelOption(languageName(f.language) ?: f.label, detail, subs.mainFile?.id == f.id, { subs.useOnline(f) })
        }
    }
}

@Composable
private fun SyncControls(ctx: PanelContext) {
    val p = PlayerTexts.current
    val subs = ctx.subs
    val fr = tx("fr", "en") == "fr"
    PanelHeading(p.subtitleSync + " · " + SubSync.label(subs.offset, fr))
    FlowRow(Modifier.padding(horizontal = 14.dp, vertical = 6.dp), horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        listOf(-10, -1, 1, 10).forEach { steps ->
            LsChip(SubSync.label(steps * SubSync.STEP, fr), false, { subs.nudge(steps) })
        }
        LsChip(p.palRate, subs.pal, { subs.togglePal() })
        LsChip(p.syncReset, false, { subs.resetSync() })
    }
}

/**
 * Outil « Marquer » (apps/web/src/player/segmentMark.ts) : type (intro, récap, générique), début et fin réglés sur la
 * lecture ; le repère est gardé sur l'appareil (prioritaire au prochain visionnage) et envoyé à lastAddon.
 */
@Composable
internal fun MarkPanel(ctx: PanelContext) {
    val p = PlayerTexts.current
    val st = ctx.state.value
    var range by remember { mutableStateOf(MarkTool.initial(st.positionSec, st.durationSec)) }
    var kind by remember { mutableStateOf(MarkTool.guess(range, st.durationSec)) }
    val now = { ctx.state.value.positionSec }
    val dur = { ctx.state.value.durationSec }
    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(horizontal = 26.dp, vertical = 8.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            listOf(SkipKind.Intro to p.intro, SkipKind.Recap to p.recap, SkipKind.Credits to p.credits).forEach { (k, label) ->
                LsChip(label, kind == k, { kind = k })
            }
        }
        MarkHandle(p.markStart, range.start, { range = MarkTool.move(range, true, it, dur()) }, now)
        MarkHandle(p.markEnd, range.end, { range = MarkTool.move(range, false, it, dur()) }, now)
        LsButton(p.markSend, {
            ctx.extras.saveMark(kind, range) { ok -> ctx.toast(if (ok) p.markSaved else p.markInvalid) }
            if (range.valid) ctx.close()
        }, enabled = range.valid)
    }
}

@Composable
private fun MarkHandle(label: String, value: Double, onMove: (Double) -> Unit, now: () -> Double) {
    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        PanelHeading(label + " · " + EndTime.clock(value))
        FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            LsChip(tx("Maintenant", "Now"), false, { onMove(now()) })
            LsChip("−5 s", false, { onMove(value - 5) })
            LsChip("−1 s", false, { onMove(value - 1) })
            LsChip("+1 s", false, { onMove(value + 1) })
            LsChip("+5 s", false, { onMove(value + 5) })
        }
    }
}
