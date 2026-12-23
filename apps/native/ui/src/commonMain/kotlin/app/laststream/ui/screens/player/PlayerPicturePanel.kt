package app.laststream.ui.screens.player

import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.detectHorizontalDragGestures
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.laststream.core.i18n.PlayerTexts
import app.laststream.player.AspectOverride
import app.laststream.player.PictureMode
import app.laststream.player.PicturePreset
import app.laststream.player.PictureSettings
import app.laststream.ui.design.Ls
import app.laststream.ui.design.LsButton
import app.laststream.ui.design.LsButtonKind
import app.laststream.ui.design.LsButtonSize
import app.laststream.ui.design.LsChip
import app.laststream.ui.design.LsText
import app.laststream.ui.screens.detail.tx
import kotlin.math.roundToInt

/**
 * Panneau Image & Audio du lecteur (réf. `apps/web/src/player/picture.ts`, `nightAudio.ts`) :
 * préréglages colorimétriques (Standard, Cinéma, Vif, Nuit), curseurs mpv (luminosité, contraste,
 * saturation, gamma, zoom), rapport d'aspect (`video-aspect-override`), mode nuit audio (`af` dynaudnorm)
 * et réinitialisation.
 */
@Composable
internal fun PlayerPicturePanel(
    settings: PictureSettings,
    nightAudio: Boolean,
    nightAudioSupported: Boolean,
    pictureMode: PictureMode,
    pictureModes: Set<PictureMode>,
    onPreset: (PicturePreset) -> Unit,
    onSettings: (PictureSettings) -> Unit,
    onReset: () -> Unit,
    onToggleNight: () -> Unit,
    onPictureMode: (PictureMode) -> Unit,
) {
    Column(
        Modifier
            .testTag("picture-panel")
            .fillMaxSize()
            .verticalScroll(rememberScrollState())
            .padding(horizontal = 24.dp, vertical = 10.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp),
    ) {
        PicturePresetRow(settings.preset, onPreset)
        PictureSlidersSection(settings, onSettings)
        AspectOverrideRow(settings.aspectOverride) { onSettings(settings.copy(aspectOverride = it)) }
        if (pictureModes.isNotEmpty()) {
            EnhancedPictureRow(pictureMode, pictureModes, onPictureMode)
        }
        if (nightAudioSupported) {
            NightAudioSection(nightAudio, onToggleNight)
        }
        LsButton(
            text = tx("Réinitialiser l'image", "Reset picture"),
            onClick = onReset,
            modifier = Modifier.testTag("picture-reset").fillMaxWidth(),
            kind = LsButtonKind.Ghost,
            size = LsButtonSize.Small,
        )
    }
}

@Composable
private fun PicturePresetRow(selected: PicturePreset, onPick: (PicturePreset) -> Unit) {
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        PanelHeading(tx("Préréglages", "Presets"))
        FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            PicturePreset.entries.forEach { preset ->
                LsChip(presetLabel(preset), selected == preset, { onPick(preset) })
            }
        }
    }
}

@Composable
private fun PictureSlidersSection(s: PictureSettings, onChange: (PictureSettings) -> Unit) {
    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
        PanelHeading(tx("Réglages image", "Picture adjustments"))
        PictureIntSlider(tx("Luminosité", "Brightness"), s.brightness, -100, 100) {
            onChange(s.copy(brightness = it))
        }
        PictureIntSlider(tx("Contraste", "Contrast"), s.contrast, -100, 100) {
            onChange(s.copy(contrast = it))
        }
        PictureIntSlider(tx("Saturation", "Saturation"), s.saturation, -100, 100) {
            onChange(s.copy(saturation = it))
        }
        PictureIntSlider(tx("Gamma", "Gamma"), s.gamma, -100, 100) {
            onChange(s.copy(gamma = it))
        }
        val zoomPct = (s.zoom * 100.0).roundToInt()
        PictureIntSlider(tx("Zoom vidéo", "Video zoom"), zoomPct, -50, 100, suffix = " %") {
            onChange(s.copy(zoom = it / 100.0))
        }
    }
}

@Composable
private fun PictureIntSlider(
    label: String,
    value: Int,
    min: Int,
    max: Int,
    suffix: String = "",
    onValue: (Int) -> Unit,
) {
    val colors = Ls.colors
    var widthPx by remember { mutableFloatStateOf(1f) }
    val frac = ((value - min).toFloat() / (max - min).toFloat()).coerceIn(0f, 1f)
    val signed = if (value > 0) "+$value$suffix" else "$value$suffix"
    Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
            LsText(label, style = Ls.type.bodySmall.copy(fontWeight = FontWeight.SemiBold), color = colors.soft)
            LsText(signed, style = Ls.type.bodySmall.copy(fontWeight = FontWeight.Bold), color = colors.text)
        }
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            LsChip("−", false, { onValue((value - 5).coerceIn(min, max)) })
            Box(
                Modifier
                    .weight(1f)
                    .height(24.dp)
                    .onSizeChanged { widthPx = it.width.toFloat().coerceAtLeast(1f) }
                    .pointerInput(min, max) {
                        detectTapGestures { o ->
                            val f = (o.x / widthPx).coerceIn(0f, 1f)
                            onValue((min + f * (max - min)).roundToInt().coerceIn(min, max))
                        }
                    }
                    .pointerInput(min, max) {
                        detectHorizontalDragGestures { change, _ ->
                            val f = (change.position.x / widthPx).coerceIn(0f, 1f)
                            onValue((min + f * (max - min)).roundToInt().coerceIn(min, max))
                        }
                    }
                    .drawBehind {
                        val h = 5.dp.toPx()
                        val top = (size.height - h) / 2f
                        drawRoundRect(colors.onMedia.copy(alpha = 0.22f), Offset(0f, top), Size(size.width, h), CornerRadius(h / 2f))
                        drawRoundRect(colors.accent, Offset(0f, top), Size(size.width * frac, h), CornerRadius(h / 2f))
                        drawCircle(colors.text, 7.dp.toPx(), Offset(size.width * frac, size.height / 2f))
                    },
            )
            LsChip("+", false, { onValue((value + 5).coerceIn(min, max)) })
        }
    }
}

@Composable
private fun AspectOverrideRow(selected: AspectOverride, onPick: (AspectOverride) -> Unit) {
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        PanelHeading(tx("Format d'image", "Aspect ratio"))
        FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            AspectOverride.entries.forEach { aspect ->
                LsChip(aspectLabel(aspect), selected == aspect, { onPick(aspect) })
            }
        }
    }
}

@Composable
private fun EnhancedPictureRow(selected: PictureMode, supported: Set<PictureMode>, onPick: (PictureMode) -> Unit) {
    val p = PlayerTexts.current
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        PanelHeading(p.picture)
        FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            (listOf(PictureMode.Off) + supported.sortedBy { it.ordinal }).forEach { m ->
                val lbl = when (m) {
                    PictureMode.Off -> p.pictureOff
                    PictureMode.Film -> p.pictureFilm
                    PictureMode.Anime -> p.pictureAnime
                }
                LsChip(lbl, selected == m, { onPick(m) })
            }
        }
    }
}

@Composable
private fun NightAudioSection(enabled: Boolean, onToggle: () -> Unit) {
    val p = PlayerTexts.current
    val colors = Ls.colors
    Column(
        Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(12.dp))
            .background(colors.onMedia.copy(alpha = 0.06f))
            .padding(12.dp),
        verticalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
            LsText(p.nightMode, style = Ls.type.cardTitle.copy(fontSize = 14.5.sp), color = colors.text)
            LsChip(if (enabled) p.on else p.off, enabled, onToggle)
        }
        LsText(
            tx(
                "Compresse la dynamique (dynaudnorm) : dialogues plus clairs, explosions adoucies.",
                "Dynamic compression (dynaudnorm): clearer dialogue, softer loud peaks.",
            ),
            style = Ls.type.cardMeta.copy(fontSize = 12.sp),
            color = colors.dim,
        )
    }
}

internal fun presetLabel(preset: PicturePreset): String = when (preset) {
    PicturePreset.Standard -> tx("Standard", "Standard")
    PicturePreset.Cinema -> tx("Cinéma", "Cinema")
    PicturePreset.Vivid -> tx("Vif", "Vivid")
    PicturePreset.Night -> tx("Nuit", "Night")
}

internal fun aspectLabel(aspect: AspectOverride): String = when (aspect) {
    AspectOverride.Auto -> tx("Auto", "Auto")
    AspectOverride.Ratio16x9 -> "16:9"
    AspectOverride.Ratio4x3 -> "4:3"
    AspectOverride.Ratio21x9 -> "21:9"
    AspectOverride.Stretch -> tx("Étiré", "Stretch")
}
