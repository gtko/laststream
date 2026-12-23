package app.laststream.ui.screens.social

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.input.clearText
import androidx.compose.foundation.text.input.rememberTextFieldState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.unit.dp
import app.laststream.core.i18n.ForumStrings
import app.laststream.core.i18n.SocialStrings
import app.laststream.core.model.ForumCategory
import app.laststream.core.model.ForumTopic
import app.laststream.ui.design.LocalLsColors
import app.laststream.ui.design.LocalLsType
import app.laststream.ui.design.LsButton
import app.laststream.ui.design.LsButtonKind
import app.laststream.ui.design.LsButtonSize
import app.laststream.ui.design.LsChip
import app.laststream.ui.design.LsText
import app.laststream.ui.nav.LocalAppGraph
import kotlinx.coroutines.launch

/** Rendu Markdown simple : paragraphes, citations (`> …`), gras (`**…**`), liens et spoilers cliquables (`||…||`). */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun ForumMarkdownView(body: String, modifier: Modifier = Modifier) {
    val blocks = remember(body) { parseForumMarkdown(body) }
    var revealed by remember(body) { mutableStateOf(setOf<Int>()) }
    val colors = LocalLsColors.current
    Column(modifier, verticalArrangement = Arrangement.spacedBy(8.dp)) {
        blocks.forEachIndexed { bi, block ->
            val segments = when (block) {
                is ForumBlock.Paragraph -> block.segments
                is ForumBlock.Quote -> block.segments
            }
            val blockMod = if (block is ForumBlock.Quote) {
                Modifier.fillMaxWidth().clip(RoundedCornerShape(8.dp)).background(colors.surface2).padding(horizontal = 12.dp, vertical = 8.dp)
            } else Modifier.fillMaxWidth()
            FlowRow(blockMod, horizontalArrangement = Arrangement.spacedBy(4.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                segments.forEachIndexed { si, seg ->
                    val key = bi * 1000 + si
                    ForumInlineView(seg, key in revealed) { revealed = if (key in revealed) revealed - key else revealed + key }
                }
            }
        }
    }
}

@Composable
private fun ForumInlineView(seg: ForumInline, spoilerOpen: Boolean, onToggleSpoiler: () -> Unit) {
    val fs = ForumStrings.current
    val colors = LocalLsColors.current
    val type = LocalLsType.current
    when (seg) {
        is ForumInline.Plain -> LsText(seg.text, style = type.body15)
        is ForumInline.Bold -> LsText(seg.text, style = type.body15.copy(fontWeight = FontWeight.Bold))
        is ForumInline.Link -> LsText(seg.label, style = type.body15.copy(textDecoration = TextDecoration.Underline), color = colors.accent)
        is ForumInline.Spoiler -> LsChip(
            text = if (spoilerOpen) seg.text else fs.spoilerHidden,
            selected = spoilerOpen,
            onClick = onToggleSpoiler,
        )
    }
}

/** Zone de réponse rapide avec bascule Aperçu / Écrire. */
@Composable
internal fun ForumReplyComposer(onSubmit: (String) -> Unit) {
    val fs = ForumStrings.current
    val body = rememberTextFieldState()
    var preview by remember { mutableStateOf(false) }
    val send = {
        val text = body.text.toString().trim()
        if (text.isNotEmpty()) { onSubmit(text); body.clearText(); preview = false }
    }
    Column(Modifier.widthIn(max = 820.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        if (preview) ForumMarkdownView(body.text.toString())
        else SocialField(body, fs.replyPlaceholder, Modifier.fillMaxWidth(), onSubmit = send)
        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            LsButton(if (preview) fs.write else fs.preview, { preview = !preview }, kind = LsButtonKind.Ghost, size = LsButtonSize.Small)
            LsButton(fs.reply, send, size = LsButtonSize.Small)
        }
    }
}

/** Formulaire de création d'un nouveau sujet du forum. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun NewTopicComposer(
    categories: List<ForumCategory>,
    initialCategoryId: String,
    onCancel: () -> Unit,
    onCreated: (ForumTopic) -> Unit,
) {
    val fs = ForumStrings.current
    val s = SocialStrings.current
    val graph = LocalAppGraph.current
    val colors = LocalLsColors.current
    val type = LocalLsType.current
    val scope = rememberCoroutineScope()
    var selectedCat by remember(initialCategoryId) { mutableStateOf(initialCategoryId) }
    val titleState = rememberTextFieldState()
    val bodyState = rememberTextFieldState()
    var preview by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    val publish: () -> Unit = {
        val t = titleState.text.toString()
        val b = bodyState.text.toString()
        if (!validateTopicInput(t, b)) {
            error = fs.invalidTopic
        } else {
            error = null
            scope.launch {
                graph.forum.createTopic(selectedCat, t, b).onSuccess(onCreated).onFailure { error = fs.forumUnavailable }
            }
        }
    }
    Column(Modifier.widthIn(max = 820.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        LsText(fs.categoryLabel, style = type.chip, color = colors.soft)
        FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            categories.forEach { c -> LsChip("${c.icon} ${c.name}", selectedCat == c.id, { selectedCat = c.id }) }
        }
        SocialField(titleState, fs.topicTitlePlaceholder, Modifier.fillMaxWidth())
        if (preview) ForumMarkdownView(bodyState.text.toString())
        else SocialField(bodyState, fs.topicBodyPlaceholder, Modifier.fillMaxWidth())
        error?.let { LsText(it, style = type.bodySmall, color = colors.dangerText) }
        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            LsButton(if (preview) fs.write else fs.preview, { preview = !preview }, kind = LsButtonKind.Ghost)
            LsButton(s.cancel, onCancel, kind = LsButtonKind.Ghost)
            LsButton(fs.publish, publish)
        }
    }
}
