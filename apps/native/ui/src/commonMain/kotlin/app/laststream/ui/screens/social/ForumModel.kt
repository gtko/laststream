package app.laststream.ui.screens.social

import app.laststream.core.i18n.ForumStrings
import app.laststream.core.i18n.fill
import app.laststream.core.model.ForumCategory
import app.laststream.core.model.ForumRole

private const val TOPIC_TITLE_MIN = 3
private const val TOPIC_TITLE_MAX = 120

/** Vue courante au sein de l'écran du forum communautaire. */
sealed interface ForumView {
    data object Home : ForumView
    data class Category(val category: ForumCategory) : ForumView
    data class Topic(val topicId: String) : ForumView
    data class NewTopic(val categoryId: String) : ForumView
}

/** Bloc Markdown simple d'un message du forum : paragraphe ou citation (`> …`). */
sealed interface ForumBlock {
    data class Paragraph(val segments: List<ForumInline>) : ForumBlock
    data class Quote(val segments: List<ForumInline>) : ForumBlock
}

/** Segment inline Markdown : texte brut, gras (`**…**`), lien (`[texte](https://…)`), spoiler masqué (`||…||`). */
sealed interface ForumInline {
    data class Plain(val text: String) : ForumInline
    data class Bold(val text: String) : ForumInline
    data class Link(val label: String, val url: String) : ForumInline
    data class Spoiler(val text: String) : ForumInline
}

private val INLINE_TOKEN = Regex("""\*\*(.+?)\*\*|\|\|(.+?)\|\||\[([^\]\n]+)]\((https?://[^)\s]+)\)""")

/** Parse un texte Markdown simple en blocs (paragraphes et citations) avec gras, liens et spoilers. */
fun parseForumMarkdown(raw: String): List<ForumBlock> {
    if (raw.isBlank()) return emptyList()
    return raw.lines().mapNotNull { line ->
        val trimmed = line.trimEnd()
        when {
            trimmed.isBlank() -> null
            trimmed.startsWith(">") -> ForumBlock.Quote(parseForumInlines(trimmed.removePrefix(">").trimStart()))
            else -> ForumBlock.Paragraph(parseForumInlines(trimmed))
        }
    }
}

/** Découpe une ligne en segments inline (`**gras**`, `||spoiler||`, `[lien](https://…)`). */
fun parseForumInlines(line: String): List<ForumInline> {
    val out = mutableListOf<ForumInline>()
    var cursor = 0
    for (match in INLINE_TOKEN.findAll(line)) {
        if (match.range.first > cursor) {
            out += ForumInline.Plain(line.substring(cursor, match.range.first))
        }
        val bold = match.groups[1]?.value
        val spoiler = match.groups[2]?.value
        val linkLabel = match.groups[3]?.value
        val linkUrl = match.groups[4]?.value
        out += when {
            bold != null -> ForumInline.Bold(bold)
            spoiler != null -> ForumInline.Spoiler(spoiler)
            linkLabel != null && linkUrl != null -> ForumInline.Link(linkLabel, linkUrl)
            else -> ForumInline.Plain(match.value)
        }
        cursor = match.range.last + 1
    }
    if (cursor < line.length) out += ForumInline.Plain(line.substring(cursor))
    return out
}

/** Vérifie le titre (3..120 caractères) et le corps non vide d'un nouveau sujet. */
fun validateTopicInput(title: String, body: String): Boolean =
    title.trim().length in TOPIC_TITLE_MIN..TOPIC_TITLE_MAX && body.trim().isNotEmpty()

/** « 1 réponse » ou « N réponses ». */
fun repliesLabel(count: Int, fs: ForumStrings): String =
    if (count == 1) fs.oneReply else fill(fs.repliesCount, "n" to count)

/** Badge de rôle éventuel pour un auteur du forum. */
fun roleBadgeLabel(role: ForumRole, fs: ForumStrings): String? = when (role) {
    ForumRole.Owner -> fs.teamBadge
    ForumRole.Mod -> fs.modBadge
    ForumRole.Member -> null
}
