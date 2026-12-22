package app.laststream.ui.screens.player

import app.laststream.ui.design.navLeaf
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.laststream.core.api.systemNowMillis
import app.laststream.ui.design.Ls
import app.laststream.ui.design.LsButton
import app.laststream.ui.design.LsButtonKind
import app.laststream.ui.design.LsButtonSize
import app.laststream.ui.design.LsIcons
import app.laststream.ui.design.LsText
import app.laststream.ui.screens.detail.tx

/** Contexte d'un mot cliqué dans la barre de sous-titres karaoké (`WordContext` dans `wordPopover.ts`). */
data class KaraokeWordSelection(
    val word: String,
    val lang: String,
    val sentence: String,
    val sentenceTr: String,
    val title: String,
    val mediaKey: String,
    val timeSec: Double,
)

/**
 * Barre de sous-titres karaoké mot-à-mot interactive (réf. `apps/web/src/karaoke/view.ts` & `wordPopover.ts`).
 * Chaque mot est cliquable : un clic met en pause la lecture (via [onWordClick]) et ouvre la bulle de
 * traduction / sauvegarde dans le carnet « Mes mots » ([WordsNotebookRepository]).
 */
@Composable
internal fun KaraokeSubtitleBar(
    line: KaraokeLine?,
    lang: String = "en",
    title: String = "",
    mediaKey: String = "",
    timeSec: Double = 0.0,
    notebook: WordsNotebookRepository? = null,
    onWordClick: ((KaraokeWordSelection) -> Unit)? = null,
    onOpenNotebook: (() -> Unit)? = null,
    modifier: Modifier = Modifier,
) {
    val colors = Ls.colors
    var picked by remember { mutableStateOf<KaraokeWordSelection?>(null) }
    var saved by remember(picked) {
        mutableStateOf(picked != null && notebook?.contains(picked!!.word, picked!!.lang) == true)
    }

    Column(
        modifier = modifier,
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        val sel = picked
        if (sel != null) {
            WordLookupPopover(
                selection = sel,
                saved = saved,
                onSave = {
                    notebook?.addWord(
                        word = sel.word,
                        lang = sel.lang,
                        sentence = sel.sentence,
                        sentenceTr = sel.sentenceTr,
                        senses = if (sel.sentenceTr.isNotBlank()) listOf(sel.sentenceTr) else emptyList(),
                        title = sel.title,
                        mediaKey = sel.mediaKey,
                        timeSec = sel.timeSec,
                        nowMs = systemNowMillis(),
                    )
                    saved = true
                },
                onOpenNotebook = onOpenNotebook,
                onClose = { picked = null },
            )
        }
        AnimatedVisibility(line != null, enter = fadeIn(tween(150)), exit = fadeOut(tween(150))) {
            val l = line ?: return@AnimatedVisibility
            KaraokeWordsBox(
                line = l,
                pickedWord = picked?.word,
                onPickWord = { word ->
                    val next = KaraokeWordSelection(
                        word = word,
                        lang = lang.ifBlank { "en" },
                        sentence = l.words.joinToString(" "),
                        sentenceTr = l.translation.orEmpty(),
                        title = title,
                        mediaKey = mediaKey,
                        timeSec = timeSec,
                    )
                    picked = next
                    onWordClick?.invoke(next)
                },
            )
        }
    }
}

@Composable
private fun KaraokeWordsBox(line: KaraokeLine, pickedWord: String?, onPickWord: (String) -> Unit) {
    val colors = Ls.colors
    Column(
        Modifier
            .testTag("karaoke-subtitle-bar")
            .clip(RoundedCornerShape(12.dp))
            .background(colors.shade.copy(alpha = 0.62f))
            .padding(horizontal = 18.dp, vertical = 10.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(4.dp),
    ) {
        FlowRow(
            horizontalArrangement = Arrangement.spacedBy(6.dp, Alignment.CenterHorizontally),
            verticalArrangement = Arrangement.spacedBy(4.dp),
        ) {
            line.words.forEachIndexed { idx, word ->
                KaraokeWordChip(
                    word = word,
                    isPast = idx < line.lit,
                    isCurrent = idx == line.lit && line.partial > 0.3f,
                    isPicked = pickedWord == word,
                    onClick = { onPickWord(word) },
                )
            }
        }
        if (!line.translation.isNullOrBlank()) {
            LsText(
                line.translation,
                style = Ls.type.body15.copy(fontSize = 16.sp, textAlign = TextAlign.Center),
                color = colors.soft,
                maxLines = 2,
            )
        }
    }
}

@Composable
private fun KaraokeWordChip(
    word: String,
    isPast: Boolean,
    isCurrent: Boolean,
    isPicked: Boolean,
    onClick: () -> Unit,
) {
    val colors = Ls.colors
    val fg = when {
        isCurrent -> colors.text
        isPast -> colors.accent
        else -> colors.text.copy(alpha = 0.58f)
    }
    val bg = when {
        isPicked -> colors.accent.copy(alpha = 0.32f)
        isCurrent -> colors.accent.copy(alpha = 0.20f)
        else -> Color.Transparent
    }
    Box(
        Modifier
            .clip(RoundedCornerShape(6.dp))
            .background(bg)
            .navLeaf()
            .clickable(onClick = onClick)
            .padding(horizontal = 4.dp, vertical = 2.dp),
    ) {
        LsText(
            word,
            style = Ls.type.heroTitle.copy(
                fontSize = if (Ls.metrics.isTv) 32.sp else 24.sp,
                letterSpacing = 0.sp,
                fontWeight = FontWeight.Bold,
            ),
            color = fg,
            maxLines = 1,
        )
    }
}

/** Bulle de traduction et sauvegarde au-dessus du mot cliqué (`showWordPopover` dans `wordPopover.ts`). */
@Composable
internal fun WordLookupPopover(
    selection: KaraokeWordSelection,
    saved: Boolean,
    onSave: () -> Unit,
    onOpenNotebook: (() -> Unit)?,
    onClose: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val colors = Ls.colors
    val cleanWord = WordsSrs.lookupForm(selection.word).ifBlank { selection.word }
    Column(
        modifier
            .testTag("word-lookup-popover")
            .widthIn(min = 260.dp, max = 380.dp)
            .clip(RoundedCornerShape(14.dp))
            .background(Color(0xF512101B))
            .border(1.dp, colors.line2, RoundedCornerShape(14.dp))
            .padding(14.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                LsText(cleanWord, style = Ls.type.rowTitle.copy(fontSize = 18.sp), color = colors.text, maxLines = 1)
                Box(
                    Modifier
                        .clip(RoundedCornerShape(6.dp))
                        .background(colors.accent.copy(alpha = 0.22f))
                        .padding(horizontal = 6.dp, vertical = 2.dp),
                ) {
                    LsText(selection.lang.uppercase(), style = Ls.type.eyebrow.copy(fontSize = 11.sp), color = colors.accent)
                }
            }
            PlayerButton(LsIcons.Close, tx("Fermer", "Close"), onClose, size = 30.dp, iconSize = 16.dp)
        }
        LsText("« ${selection.sentence} »", style = Ls.type.bodySmall, color = colors.soft, maxLines = 3)
        if (selection.sentenceTr.isNotBlank()) {
            LsText(selection.sentenceTr, style = Ls.type.bodySmall.copy(fontWeight = FontWeight.SemiBold), color = colors.text, maxLines = 3)
        }
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            LsButton(
                text = if (saved) tx("Dans ton carnet ✓", "In your notebook ✓") else tx("Ajouter au carnet", "Add to notebook"),
                onClick = onSave,
                enabled = !saved,
                size = LsButtonSize.Small,
            )
            if (onOpenNotebook != null) {
                LsButton(
                    text = tx("Mes mots", "My words"),
                    onClick = { onClose(); onOpenNotebook() },
                    kind = LsButtonKind.Ghost,
                    size = LsButtonSize.Small,
                )
            }
        }
    }
}
