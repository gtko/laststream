package app.laststream.ui.screens.player

import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.laststream.core.model.StreamSource
import app.laststream.ui.design.Ls
import app.laststream.ui.design.LsText
import app.laststream.ui.screens.detail.tx

/** Lignes « Lecture » du panneau Infos (panelData('info') du web) pour la source en cours. */
internal fun infoRows(s: StreamSource?, minutes: Int): List<Pair<String, String>> {
    if (s == null) return emptyList()
    val unknown = tx("Inconnu", "Unknown")
    val quality = listOfNotNull(SourceChoice.qualityTag(s), SourceFacts.sourceType(s), SourceFacts.codec(s)) + SourceFacts.hdr(s)
    val size = listOfNotNull(SourceChoice.sizeLabel(s.sizeBytes, tx("fr", "en") == "fr"), SourceFacts.bitrateLabel(s, minutes))
    return listOfNotNull(
        tx("Moteur", "Engine") to "mpv",
        tx("Qualité", "Quality") to quality.joinToString(" · ").ifEmpty { unknown },
        tx("Origine", "Origin") to s.origin.ifBlank { unknown },
        tx("Audio", "Audio") to SourceFacts.audio(s).ifEmpty { unknown },
        tx("Taille", "Size") to size.joinToString(" · ").ifEmpty { unknown },
        tx("Statut", "Status") to if (SourceFacts.cached(s)) tx("Débridé · En cache ⚡", "Debrid · Cached ⚡") else tx("Lien direct", "Direct link"),
        tx("Fichier", "File") to (s.filename ?: "—"),
        s.releaseGroup?.let { tx("Release", "Release") to it },
    )
}

/** Panneau Infos (`infoHtml` de panels.ts) : titre, épisode, note, synopsis, distribution, puis la lecture en cours. */
@Composable
internal fun InfoPanel(ctx: PanelContext, title: String, episodeLine: String?, synopsis: String?, rating: Double?) {
    val colors = Ls.colors
    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(start = 22.dp, end = 18.dp, bottom = 18.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
        LsText(title, style = Ls.type.heroTitle.copy(fontSize = 24.sp, fontWeight = FontWeight.ExtraBold, letterSpacing = (-0.24).sp), color = colors.text)
        episodeLine?.let { LsText(it, style = Ls.type.body15.copy(fontWeight = FontWeight.Bold), color = colors.soft) }
        rating?.takeIf { it > 0 }?.let { LsText("★ " + ((it * 10).toInt() / 10.0) + " / 10", style = Ls.type.body15.copy(fontWeight = FontWeight.ExtraBold), color = colors.accent) }
        synopsis?.let { LsText(it, style = Ls.type.body15.copy(fontSize = 15.sp, lineHeight = 24.sp), color = colors.soft) }
        val cast = ctx.extras.cast
        if (cast.isNotEmpty()) {
            PanelHeading(tx("Distribution", "Cast"))
            Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(12.dp)) { cast.take(12).forEach { CastChip(it) } }
        }
        PanelHeading(tx("Lecture", "Playback"))
        infoRows(ctx.session.current, ctx.session.budget.minutes).forEach { (k, v) ->
            Row(Modifier.fillMaxWidth().padding(vertical = 5.dp), horizontalArrangement = Arrangement.spacedBy(16.dp)) {
                LsText(k, style = Ls.type.contLeft.copy(fontSize = 13.sp, fontWeight = FontWeight.Bold), color = colors.dim)
                LsText(v, Modifier.weight(1f), style = Ls.type.body15.copy(fontSize = 14.sp, fontWeight = FontWeight.Bold, textAlign = TextAlign.End), color = colors.text)
            }
        }
    }
}
