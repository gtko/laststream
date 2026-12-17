package app.laststream.ui.screens.words

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.laststream.core.api.systemNowMillis
import app.laststream.ui.design.Ls
import app.laststream.ui.design.LsButton
import app.laststream.ui.design.LsButtonKind
import app.laststream.ui.design.LsButtonSize
import app.laststream.ui.design.LsIcons
import app.laststream.ui.design.LsText
import app.laststream.ui.nav.LocalAppGraph
import app.laststream.ui.screens.detail.tx
import app.laststream.ui.screens.player.ReviewGrade
import app.laststream.ui.screens.player.WordCard
import app.laststream.ui.screens.player.WordsNotebookRepository
import app.laststream.ui.screens.player.WordsSrs

/**
 * Écran « Mon carnet de mots » (parité `apps/web/src/ui/words.ts`, LAST-1729) :
 * liste des mots sauvegardés depuis les sous-titres karaoké et séance de révisions espacées SM-2.
 */
@Composable
fun WordsScreen(
    repository: WordsNotebookRepository? = null,
    nowProvider: () -> Long = { systemNowMillis() },
) {
    val graph = LocalAppGraph.current
    val repo = remember(repository, graph) { repository ?: WordsNotebookRepository(graph.settings) }
    val cards by repo.cards.collectAsState()
    val now = nowProvider()
    val due = remember(cards, now) { WordsSrs.dueCards(cards, now) }

    var reviewQueue by remember { mutableStateOf<List<String>?>(null) }
    var reviewFlipped by remember { mutableStateOf(false) }
    var reviewDone by remember { mutableIntStateOf(0) }

    Column(
        Modifier
            .testTag("words-screen")
            .fillMaxSize()
            .verticalScroll(rememberScrollState())
            .padding(horizontal = 28.dp, vertical = 24.dp),
        verticalArrangement = Arrangement.spacedBy(18.dp),
    ) {
        WordsHeader()
        val queue = reviewQueue
        if (queue != null) {
            WordsReviewSession(
                queue = queue,
                cards = cards,
                flipped = reviewFlipped,
                doneCount = reviewDone,
                nowMs = now,
                onFlip = { reviewFlipped = true },
                onGrade = { card, grade ->
                    repo.review(card.id, grade, nowProvider())
                    val tail = queue.drop(1)
                    reviewQueue = if (grade == ReviewGrade.Again) tail + card.id else tail
                    if (grade != ReviewGrade.Again) reviewDone++
                    reviewFlipped = false
                },
                onBack = {
                    reviewQueue = null
                    reviewFlipped = false
                    reviewDone = 0
                },
            )
        } else if (cards.isEmpty()) {
            WordsEmptyState()
        } else {
            WordsSummaryCard(
                dueCount = due.size,
                totalCount = cards.size,
                onStartReview = {
                    reviewQueue = due.map { it.id }
                    reviewFlipped = false
                    reviewDone = 0
                },
            )
            Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                cards.forEach { card ->
                    WordListItem(card = card, onDelete = { repo.delete(card.id) })
                }
            }
        }
    }
}

@Composable
private fun WordsHeader() {
    val colors = Ls.colors
    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        LsText(tx("Apprendre une langue", "Learn a language"), style = Ls.type.eyebrow, color = colors.accent, uppercase = true)
        LsText(tx("Mon carnet de mots", "My word notebook"), style = Ls.type.heroTitle.copy(fontSize = 30.sp), color = colors.text)
        LsText(
            tx(
                "Touche un mot dans les sous-titres karaoké pour voir son sens et le garder ici. Les révisions espacées te le rappellent au bon moment.",
                "Tap a word in karaoke subtitles to see its meaning and save it here. Spaced repetition brings it back right before you forget.",
            ),
            style = Ls.type.body15,
            color = colors.soft,
        )
    }
}

@Composable
private fun WordsEmptyState() {
    val colors = Ls.colors
    Column(
        Modifier
            .testTag("words-empty")
            .fillMaxWidth()
            .clip(RoundedCornerShape(16.dp))
            .background(colors.surface)
            .border(1.dp, colors.line2, RoundedCornerShape(16.dp))
            .padding(24.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        LsText(tx("Ton carnet est vide pour l'instant.", "Your notebook is empty for now."), style = Ls.type.rowTitle, color = colors.text)
        LsText(
            tx(
                "Active « Karaoké » dans les réglages du lecteur, puis clique sur un mot pendant le film.",
                "Enable Karaoke in player settings, then click any word while watching.",
            ),
            style = Ls.type.bodySmall,
            color = colors.dim,
        )
    }
}

@Composable
private fun WordsSummaryCard(dueCount: Int, totalCount: Int, onStartReview: () -> Unit) {
    val colors = Ls.colors
    val dueLabel = if (dueCount <= 1) tx("$dueCount mot à réviser", "$dueCount word to review") else tx("$dueCount mots à réviser", "$dueCount words to review")
    val totalLabel = if (totalCount <= 1) tx("$totalCount mot dans le carnet", "$totalCount word in notebook") else tx("$totalCount mots dans le carnet", "$totalCount words in notebook")
    Row(
        Modifier
            .testTag("words-summary")
            .fillMaxWidth()
            .clip(RoundedCornerShape(16.dp))
            .background(colors.surface)
            .border(1.dp, colors.line2, RoundedCornerShape(16.dp))
            .padding(18.dp),
        horizontalArrangement = Arrangement.SpaceBetween,
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
            LsText("$dueLabel · $totalLabel", style = Ls.type.cardTitle.copy(fontSize = 16.sp), color = colors.text)
            if (dueCount == 0) {
                LsText(tx("Rien à réviser : reviens plus tard.", "Nothing due: come back later."), style = Ls.type.bodySmall, color = colors.dim)
            }
        }
        if (dueCount > 0) {
            LsButton(tx("Réviser maintenant", "Review now"), onStartReview, modifier = Modifier.testTag("words-start-review"))
        }
    }
}

@Composable
private fun WordListItem(card: WordCard, onDelete: () -> Unit) {
    val colors = Ls.colors
    Row(
        Modifier
            .testTag("word-card-${card.id}")
            .fillMaxWidth()
            .clip(RoundedCornerShape(14.dp))
            .background(colors.surface)
            .border(1.dp, colors.line2, RoundedCornerShape(14.dp))
            .padding(16.dp),
        horizontalArrangement = Arrangement.SpaceBetween,
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                LsText(card.word, style = Ls.type.rowTitle.copy(fontSize = 18.sp), color = colors.text)
                Box(
                    Modifier
                        .clip(RoundedCornerShape(6.dp))
                        .background(colors.accent.copy(alpha = 0.2f))
                        .padding(horizontal = 6.dp, vertical = 2.dp),
                ) {
                    LsText(card.lang.uppercase(), style = Ls.type.eyebrow.copy(fontSize = 11.sp), color = colors.accent)
                }
            }
            card.senses.firstOrNull()?.let {
                LsText(it, style = Ls.type.bodySmall.copy(fontWeight = FontWeight.SemiBold), color = colors.text)
            }
            HighlightedQuote(card.sentence, card.word)
            if (card.title.isNotBlank()) {
                LsText(card.title, style = Ls.type.cardMeta, color = colors.dim)
            }
        }
        LsButton(
            text = tx("Retirer", "Remove"),
            onClick = onDelete,
            kind = LsButtonKind.Ghost,
            size = LsButtonSize.Small,
            icon = LsIcons.Close,
        )
    }
}

@Composable
private fun WordsReviewSession(
    queue: List<String>,
    cards: List<WordCard>,
    flipped: Boolean,
    doneCount: Int,
    nowMs: Long,
    onFlip: () -> Unit,
    onGrade: (WordCard, ReviewGrade) -> Unit,
    onBack: () -> Unit,
) {
    val colors = Ls.colors
    val card = queue.firstOrNull()?.let { id -> cards.firstOrNull { it.id == id } }
    if (card == null) {
        val label = if (doneCount <= 1) tx("$doneCount carte révisée", "$doneCount card reviewed") else tx("$doneCount cartes révisées", "$doneCount cards reviewed")
        Column(
            Modifier
                .testTag("words-review-done")
                .fillMaxWidth()
                .clip(RoundedCornerShape(16.dp))
                .background(colors.surface)
                .border(1.dp, colors.line2, RoundedCornerShape(16.dp))
                .padding(24.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            LsText(label, style = Ls.type.rowTitle, color = colors.text)
            LsButton(tx("Retour au carnet", "Back to notebook"), onBack)
        }
        return
    }
    val french = tx("fr", "en") == "fr"
    Column(
        Modifier
            .testTag("words-review-card")
            .widthIn(max = 620.dp)
            .fillMaxWidth()
            .clip(RoundedCornerShape(18.dp))
            .background(colors.surface)
            .border(1.dp, colors.line2, RoundedCornerShape(18.dp))
            .padding(22.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp),
    ) {
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
            LsText("${doneCount + 1} / ${doneCount + queue.size}", style = Ls.type.cardMeta, color = colors.dim)
            LsButton(tx("Quitter", "Exit"), onBack, kind = LsButtonKind.Ghost, size = LsButtonSize.Small)
        }
        LsText(card.word, style = Ls.type.heroTitle.copy(fontSize = 28.sp), color = colors.text)
        HighlightedQuote(card.sentence, card.word)
        if (card.title.isNotBlank()) LsText(card.title, style = Ls.type.cardMeta, color = colors.dim)
        if (!flipped) {
            LsButton(tx("Voir le sens", "Show meaning"), onFlip, modifier = Modifier.testTag("words-flip"))
        } else {
            WordsReviewBack(card, nowMs, french) { grade -> onGrade(card, grade) }
        }
    }
}

@Composable
private fun WordsReviewBack(card: WordCard, nowMs: Long, french: Boolean, onGrade: (ReviewGrade) -> Unit) {
    val colors = Ls.colors
    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
        if (card.senses.isNotEmpty()) {
            card.senses.forEachIndexed { idx, sense ->
                LsText("${idx + 1}. $sense", style = Ls.type.body15, color = colors.text)
            }
        } else {
            LsText(tx("Pas de définition gardée pour ce mot.", "No saved definition for this word."), style = Ls.type.bodySmall, color = colors.dim)
        }
        if (card.sentenceTr.isNotBlank()) {
            LsText(card.sentenceTr, style = Ls.type.bodySmall, color = colors.soft)
        }
        FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            listOf(
                ReviewGrade.Again to tx("À revoir", "Again"),
                ReviewGrade.Hard to tx("Difficile", "Hard"),
                ReviewGrade.Good to tx("Bien", "Good"),
                ReviewGrade.Easy to tx("Facile", "Easy"),
            ).forEach { (grade, label) ->
                val delay = WordsSrs.delayLabel(card, grade, nowMs, french)
                LsButton(
                    text = "$label · $delay",
                    onClick = { onGrade(grade) },
                    kind = if (grade == ReviewGrade.Good) LsButtonKind.Primary else LsButtonKind.Ghost,
                    size = LsButtonSize.Small,
                )
            }
        }
    }
}

@Composable
private fun HighlightedQuote(sentence: String, word: String) {
    val colors = Ls.colors
    val parts = remember(sentence, word) { WordsSrs.highlightWordParts(sentence, word) }
    val annotated = buildAnnotatedString {
        append("« ")
        parts.forEach { p ->
            if (p.highlighted) {
                withStyle(SpanStyle(color = colors.accent, fontWeight = FontWeight.Bold)) { append(p.text) }
            } else {
                append(p.text)
            }
        }
        append(" »")
    }
    androidx.compose.foundation.text.BasicText(annotated, style = Ls.type.bodySmall.copy(color = colors.soft))
}
