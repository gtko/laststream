package app.laststream.ui.screens.player

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.State
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import app.laststream.core.i18n.PlayerTexts
import app.laststream.core.i18n.Strings
import app.laststream.core.model.SkipKind
import app.laststream.player.PictureMode
import app.laststream.player.PlayerState
import app.laststream.ui.design.Ls
import app.laststream.ui.design.LsChip
import app.laststream.ui.design.LsText
import app.laststream.ui.screens.detail.EndTime
import app.laststream.ui.screens.detail.tx

/** Ce dont les panneaux du lecteur complet ont besoin. */
internal class PanelContext(
    val session: PlayerSession,
    val extras: PlayerExtras,
    val subs: SubtitleTools,
    val state: State<PlayerState>,
    val open: (PlayerPanel) -> Unit,
    val close: () -> Unit,
    val toast: (String) -> Unit,
    val openPerson: (String) -> Unit = {},
    /** Quitte la lecture pour la page de la soirée, qui la relance pour tout le monde. */
    val openParty: (String) -> Unit = {},
)

/** Titre d'un panneau du lecteur complet. */
internal fun panelTitle(panel: PlayerPanel): String {
    val p = PlayerTexts.current
    return when (panel) {
        PlayerPanel.Episodes -> p.episodes
        PlayerPanel.Subtitles -> p.onlineSubtitles
        PlayerPanel.Chapters -> p.chapters
        PlayerPanel.Dialog -> p.dialogSearch
        PlayerPanel.Who -> p.whoOnScreen
        PlayerPanel.Recap -> p.recap
        PlayerPanel.Mark -> p.mark
        PlayerPanel.Speed -> p.settings
        PlayerPanel.Social -> tx("Social · Avec qui ?", "Social · Watching with")
        PlayerPanel.Clip -> tx("Partager un extrait", "Share a clip")
        PlayerPanel.Picture -> tx("Image et audio", "Picture & audio")
        PlayerPanel.Cinema -> tx("Mode cinéma", "Cinema mode")
        else -> ""
    }
}

/** Contenu des panneaux ajoutés (épisodes, chapitres, dialogues, casting, « Précédemment », marquage, sous-titres en ligne). */
@Composable
internal fun FeaturePanel(panel: PlayerPanel, ctx: PanelContext) {
    when (panel) {
        PlayerPanel.Episodes -> EpisodesPanel(ctx)
        PlayerPanel.Subtitles -> OnlineSubtitlesPanel(ctx)
        PlayerPanel.Chapters -> ChaptersPanel(ctx)
        PlayerPanel.Dialog -> DialogPanel(ctx)
        PlayerPanel.Who -> WhoPanel(ctx)
        PlayerPanel.Recap -> RecapPanel(ctx)
        PlayerPanel.Mark -> MarkPanel(ctx)
        PlayerPanel.Social -> SocialPanel(ctx)
        PlayerPanel.Clip -> ClipPanel(ctx)
        PlayerPanel.Cinema -> CinemaPanel(ctx.extras.cinema)
        PlayerPanel.Picture -> PlayerPicturePanel(
            settings = ctx.extras.pictureSettings,
            nightAudio = ctx.extras.night,
            nightAudioSupported = ctx.extras.capabilities.nightAudio,
            pictureMode = ctx.extras.picture,
            pictureModes = ctx.extras.capabilities.pictureModes,
            onPreset = ctx.extras::applyPicturePreset,
            onSettings = ctx.extras::updatePictureSettings,
            onReset = ctx.extras::resetPictureSettings,
            onToggleNight = ctx.extras::toggleNight,
            onPictureMode = ctx.extras::choosePicture,
        )
        else -> {}
    }
}

@Composable
private fun PanelColumn(content: @Composable () -> Unit) {
    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(horizontal = 12.dp, vertical = 4.dp), verticalArrangement = Arrangement.spacedBy(2.dp)) {
        content()
    }
}

@Composable
private fun Note(text: String) {
    LsText(text, Modifier.padding(14.dp), style = Ls.type.body15, color = Ls.colors.dim)
}

/**
 * Réglages (`.lp-speeds` et suite) : vitesse, mode nuit, image améliorée, karaoké, puis les outils (chapitres, dialogues,
 * casting, « Précédemment », marquage, extrait de 15 s).
 */
@Composable
internal fun SettingsPanel(ctx: PanelContext) {
    val p = PlayerTexts.current
    val caps = ctx.extras.capabilities
    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState())) {
        SpeedPanel(ctx.state) { v ->
            ctx.session.engine.setSpeed(v)
            ctx.toast("${tx("Vitesse", "Speed")} · ${formatSpeedLabel(v)}")
        }
        Column(Modifier.padding(horizontal = 26.dp, vertical = 8.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            ToggleSetting(p.autoSkip, ctx.extras.autoSkip) { ctx.extras.toggleAutoSkip() }
            if (caps.nightAudio) ToggleSetting(p.nightMode, ctx.extras.night) { ctx.extras.toggleNight() }
            if (caps.pictureModes.isNotEmpty()) PictureSetting(ctx)
            if (ctx.subs.karaokeAvailable) ToggleSetting(p.karaoke, ctx.subs.karaoke) { ctx.subs.toggleKaraoke() }
        }
        ToolLinks(ctx)
    }
}

private fun formatSpeedLabel(v: Double): String {
    val raw = if (v % 1.0 == 0.0) v.toInt().toString() else v.toString()
    val sep = if (tx("fr", "en") == "fr") ',' else '.'
    return raw.replace('.', sep) + "×"
}

/** Réglage oui / non : titre puis une pastille « Activé » / « Désactivé ». */
@Composable
private fun ToggleSetting(title: String, on: Boolean, onToggle: () -> Unit) {
    val p = PlayerTexts.current
    PanelHeading(title)
    LsChip(if (on) p.on else p.off, on, onToggle)
}

/** Profils d'image proposés par le moteur, « Désactivé » en tête. */
@Composable
private fun PictureSetting(ctx: PanelContext) {
    PanelHeading(PlayerTexts.current.picture)
    FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        (listOf(PictureMode.Off) + ctx.extras.capabilities.pictureModes.sortedBy { it.ordinal }).forEach { m ->
            LsChip(pictureLabel(m), ctx.extras.picture == m, { ctx.extras.choosePicture(m) })
        }
    }
}

private fun pictureLabel(m: PictureMode): String = PlayerTexts.current.let {
    when (m) {
        PictureMode.Off -> it.pictureOff
        PictureMode.Film -> it.pictureFilm
        PictureMode.Anime -> it.pictureAnime
    }
}

@Composable
private fun ToolLinks(ctx: PanelContext) {
    val p = PlayerTexts.current
    Column(Modifier.padding(horizontal = 12.dp, vertical = 6.dp), verticalArrangement = Arrangement.spacedBy(2.dp)) {
        if (ctx.extras.chapters.isNotEmpty()) PanelOption(p.chapters, tx("PagePréc / PageSuiv", "PageUp / PageDown"), false, { ctx.open(PlayerPanel.Chapters) })
        PanelOption(p.dialogSearch, tx("Touche D", "Key D"), false, { ctx.open(PlayerPanel.Dialog) })
        PanelOption(p.whoOnScreen, tx("Touche I", "Key I"), false, { ctx.open(PlayerPanel.Who) })
        if (ctx.extras.recap != null) PanelOption(p.recap, null, false, { ctx.open(PlayerPanel.Recap) })
        PanelOption(p.mark, tx("Intro, récap ou générique", "Intro, recap or credits"), false, { ctx.open(PlayerPanel.Mark) })
        PanelOption(tx("Image et audio", "Picture & audio"), tx("Préréglages, curseurs, mode nuit", "Presets, sliders, night mode"), false, { ctx.open(PlayerPanel.Picture) })
        PanelOption(tx("Social · Avec qui ?", "Social · Watching with"), tx("Soirée, amis sur ce titre", "Watch party, friends watching"), false, { ctx.open(PlayerPanel.Social) })
        PanelOption(tx("Partager un extrait", "Share a clip"), tx("Touche X · 5 à 15 s", "Key X · 5 to 15 s"), false, { ctx.open(PlayerPanel.Clip) })
    }
}

/** Extrait des 15 dernières secondes, avec un message à la fin. */
internal fun clipNow(ctx: PanelContext) {
    ctx.extras.clip { r ->
        val p = PlayerTexts.current
        ctx.toast(r.fold({ p.clipSaved.replace("{path}", it) }, { p.clipFailed }))
    }
}

/** Liste des épisodes de la saison (`.lp-panel.is-eps`) : l'épisode en cours coché ; un clic lance l'épisode. */
@Composable
private fun EpisodesPanel(ctx: PanelContext) {
    val r = ctx.session.request
    PanelColumn {
        if (ctx.session.episodes.isEmpty()) Note(Strings.current.loading)
        ctx.session.episodes.forEach { e ->
            val current = e.season == r.season && e.number == r.episode
            val detail = listOfNotNull(e.runtimeMin?.let { Strings.current.minutes(it) }, Strings.current.watched.takeIf { e.watched }).joinToString(" · ").ifEmpty { null }
            PanelOption("${e.number}. ${e.title}", detail, current, { if (!current) { ctx.close(); ctx.session.playEpisode(e) } })
        }
    }
}

/** Chapitres automatiques : scène (titre du fichier ou première réplique), intro, générique ; un clic y saute. */
@Composable
private fun ChaptersPanel(ctx: PanelContext) {
    val p = PlayerTexts.current
    val pos by remember { derivedStateOf { ctx.state.value.positionSec } }
    PanelColumn {
        ctx.extras.chapters.forEach { c ->
            val name = when (c.kind) {
                SkipKind.Intro -> p.intro
                SkipKind.Credits -> p.credits
                SkipKind.Recap -> p.recap
                else -> c.title ?: p.sceneN.replace("{n}", c.n.toString())
            }
            val detail = listOfNotNull(EndTime.clock(c.start), c.quote?.let { "« $it »" }).joinToString(" · ")
            PanelOption(name, detail, pos >= c.start && pos < c.end, { ctx.session.engine.seek(c.start); ctx.close() })
        }
    }
}

/** « Précédemment » : les épisodes juste avant, puis là où on s'est arrêté. */
@Composable
private fun RecapPanel(ctx: PanelContext) {
    val p = PlayerTexts.current
    val recap = ctx.extras.recap
    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(horizontal = 26.dp, vertical = 8.dp), verticalArrangement = Arrangement.spacedBy(14.dp)) {
        if (recap == null) { Note(p.recapNothing); return@Column }
        recap.before.forEach { RecapItem("S${it.season} · ${tx("É", "E")}${it.episode} · ${it.name}", it.text) }
        PanelHeading(p.recapLast)
        RecapItem("S${recap.last.season} · ${tx("É", "E")}${recap.last.episode} · ${recap.last.name}", recap.last.text)
    }
}

@Composable
private fun RecapItem(head: String, text: String) {
    Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
        LsText(head, style = Ls.type.cardTitle, color = Ls.colors.text, maxLines = 1)
        if (text.isNotEmpty()) LsText(text, style = Ls.type.bodySmall, color = Ls.colors.soft)
    }
}
