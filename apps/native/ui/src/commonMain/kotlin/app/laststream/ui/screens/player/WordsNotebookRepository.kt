package app.laststream.ui.screens.player

import app.laststream.core.repo.Settings
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlin.math.max
import kotlin.math.roundToInt
import kotlin.math.roundToLong

/** Note d'auto-évaluation lors d'une révision espacée (`Grade` dans `apps/web/src/karaoke/notebook.ts`). */
enum class ReviewGrade(val code: Int) {
    Again(0),
    Hard(1),
    Good(2),
    Easy(3),
}

/** État de révision espacée SM-2 simplifié (`Srs` dans `notebook.ts`). */
data class SrsState(
    val dueMs: Long,
    val intervalDays: Int = 0,
    val ease: Double = 2.5,
    val reps: Int = 0,
    val lapses: Int = 0,
)

/** Carte de vocabulaire enregistrée dans le carnet « Mes mots » (`WordCard` dans `notebook.ts`). */
data class WordCard(
    val id: String,
    val word: String,
    val lang: String,
    val sentence: String,
    val sentenceTr: String = "",
    val senses: List<String> = emptyList(),
    val title: String = "",
    val mediaKey: String = "",
    val timeSec: Double = 0.0,
    val addedMs: Long = 0L,
    val srs: SrsState = SrsState(0L),
)

/** Segment de phrase pour mettre en évidence le mot cible dans la réplique. */
data class HighlightedPart(val text: String, val highlighted: Boolean)

/**
 * Planification façon Anki (SM-2 simplifié, port exact de `apps/web/src/karaoke/notebook.ts`) et
 * normalisation de mots pour le carnet « Mes mots ». Fonctions pures, testées.
 */
object WordsSrs {
    const val MINUTE_MS = 60_000L
    const val HOUR_MS = 3_600_000L
    const val DAY_MS = 86_400_000L
    private val LEARN_STEPS_MIN = listOf(1, 10)
    private val TRIM_PUNCT = Regex("""^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$""")

    fun newSrs(nowMs: Long): SrsState = SrsState(dueMs = nowMs, intervalDays = 0, ease = 2.5, reps = 0, lapses = 0)

    fun lookupForm(raw: String): String = raw.trim().replace(TRIM_PUNCT, "").trim()

    fun cardId(word: String, lang: String): String = "${lang.lowercase()}|${lookupForm(word).lowercase()}"

    /** Prochaine échéance après une réponse (SM-2 simplifié, identique au web). */
    fun schedule(s: SrsState, grade: ReviewGrade, nowMs: Long): SrsState {
        if (grade == ReviewGrade.Again) {
            val lapses = s.lapses + if (s.intervalDays > 0) 1 else 0
            val ease = max(1.3, s.ease - if (s.intervalDays > 0) 0.2 else 0.0)
            return SrsState(dueMs = nowMs + LEARN_STEPS_MIN.first() * MINUTE_MS, intervalDays = 0, ease = ease, reps = 0, lapses = lapses)
        }
        if (s.intervalDays == 0) return scheduleLearning(s, grade, nowMs)
        var ease = s.ease
        val interval = when (grade) {
            ReviewGrade.Hard -> {
                ease = max(1.3, ease - 0.15)
                max(s.intervalDays + 1, (s.intervalDays * 1.2).roundToInt())
            }
            ReviewGrade.Good -> max(s.intervalDays + 1, (s.intervalDays * ease).roundToInt())
            ReviewGrade.Easy -> {
                ease += 0.15
                max(s.intervalDays + 1, (s.intervalDays * ease * 1.3).roundToInt())
            }
            ReviewGrade.Again -> 0
        }
        return SrsState(dueMs = nowMs + interval * DAY_MS, intervalDays = interval, ease = ease, reps = s.reps + 1, lapses = s.lapses)
    }

    private fun scheduleLearning(s: SrsState, grade: ReviewGrade, nowMs: Long): SrsState {
        if (grade == ReviewGrade.Easy) {
            return SrsState(dueMs = nowMs + 4L * DAY_MS, intervalDays = 4, ease = s.ease + 0.15, reps = s.reps + 1, lapses = s.lapses)
        }
        if (grade == ReviewGrade.Good && s.reps >= 1) {
            return SrsState(dueMs = nowMs + DAY_MS, intervalDays = 1, ease = s.ease, reps = s.reps + 1, lapses = s.lapses)
        }
        val idx = (s.reps + if (grade == ReviewGrade.Good) 1 else 0).coerceAtMost(LEARN_STEPS_MIN.lastIndex)
        val stepMin = LEARN_STEPS_MIN[idx]
        val nextReps = if (grade == ReviewGrade.Good) s.reps + 1 else s.reps
        return SrsState(dueMs = nowMs + stepMin * MINUTE_MS, intervalDays = 0, ease = s.ease, reps = nextReps, lapses = s.lapses)
    }

    /** Cartes à réviser maintenant, les plus en retard d'abord. */
    fun dueCards(cards: List<WordCard>, nowMs: Long): List<WordCard> =
        cards.filter { it.srs.dueMs <= nowMs }.sortedBy { it.srs.dueMs }

    /** Délai lisible avant la prochaine révision si l'on répond [grade]. */
    fun delayLabel(card: WordCard, grade: ReviewGrade, nowMs: Long, french: Boolean = true): String {
        val ms = (schedule(card.srs, grade, nowMs).dueMs - nowMs).coerceAtLeast(MINUTE_MS)
        if (ms < HOUR_MS) return "${max(1L, (ms.toDouble() / MINUTE_MS).roundToLong())} min"
        if (ms < DAY_MS) return "${(ms.toDouble() / HOUR_MS).roundToLong()} h"
        val days = (ms.toDouble() / DAY_MS).roundToLong()
        return if (french) {
            if (days == 1L) "1 jour" else "$days jours"
        } else {
            if (days == 1L) "1 day" else "$days days"
        }
    }

    /** Découpe la réplique en morceaux en marquant les occurrences du mot cible (sans casse ni accents). */
    fun highlightWordParts(sentence: String, word: String): List<HighlightedPart> {
        val target = TextNorm.fold(lookupForm(word))
        if (target.isEmpty() || sentence.isEmpty()) return listOf(HighlightedPart(sentence, false))
        val tokens = sentence.split(Regex("(?<=\\s)|(?=\\s)")).filter { it.isNotEmpty() }
        return tokens.map { token ->
            val bare = lookupForm(token)
            HighlightedPart(token, bare.isNotEmpty() && TextNorm.fold(bare) == target)
        }
    }
}

/** Sérialisation texte autonome des cartes du carnet (une carte par ligne, champs échappés). */
internal object WordsCodec {
    fun encode(cards: List<WordCard>): String = cards.joinToString("\n") { c ->
        listOf(
            esc(c.id), esc(c.word), esc(c.lang), esc(c.sentence), esc(c.sentenceTr),
            c.senses.joinToString("\u001F") { esc(it) },
            esc(c.title), esc(c.mediaKey), c.timeSec.toString(), c.addedMs.toString(),
            c.srs.dueMs.toString(), c.srs.intervalDays.toString(), c.srs.ease.toString(),
            c.srs.reps.toString(), c.srs.lapses.toString(),
        ).joinToString("\t")
    }

    fun decode(raw: String): List<WordCard> = raw.lineSequence()
        .filter { it.isNotBlank() }
        .mapNotNull(::decodeLine)
        .toList()

    private fun decodeLine(line: String): WordCard? {
        val f = line.split('\t')
        if (f.size < 15) return null
        val senses = if (f[5].isEmpty()) emptyList() else f[5].split('\u001F').map(::unesc)
        return WordCard(
            id = unesc(f[0]),
            word = unesc(f[1]),
            lang = unesc(f[2]),
            sentence = unesc(f[3]),
            sentenceTr = unesc(f[4]),
            senses = senses,
            title = unesc(f[6]),
            mediaKey = unesc(f[7]),
            timeSec = f[8].toDoubleOrNull() ?: 0.0,
            addedMs = f[9].toLongOrNull() ?: 0L,
            srs = SrsState(
                dueMs = f[10].toLongOrNull() ?: 0L,
                intervalDays = f[11].toIntOrNull() ?: 0,
                ease = f[12].toDoubleOrNull() ?: 2.5,
                reps = f[13].toIntOrNull() ?: 0,
                lapses = f[14].toIntOrNull() ?: 0,
            ),
        )
    }

    private fun esc(s: String): String = s
        .replace("\\", "\\\\")
        .replace("\t", "\\t")
        .replace("\n", "\\n")
        .replace("\r", "\\r")

    private fun unesc(s: String): String = buildString(s.length) {
        var i = 0
        while (i < s.length) {
            if (s[i] == '\\' && i + 1 < s.length) {
                append(when (s[i + 1]) { 't' -> '\t'; 'n' -> '\n'; 'r' -> '\r'; '\\' -> '\\'; else -> s[i + 1] })
                i += 2
            } else {
                append(s[i])
                i++
            }
        }
    }
}

/**
 * Dépôt local du carnet « Mes mots », persisté sur l'appareil dans [Settings].
 * Sans réseau : chaque ajout, révision ou suppression est immédiatement sauvegardé et exposé via [cards].
 */
class WordsNotebookRepository(
    private val store: Settings,
    private val storageKey: String = STORAGE_KEY,
) {
    private val _cards = MutableStateFlow(load())
    val cards: StateFlow<List<WordCard>> = _cards.asStateFlow()

    fun list(): List<WordCard> = _cards.value

    fun due(nowMs: Long): List<WordCard> = WordsSrs.dueCards(_cards.value, nowMs)

    fun contains(word: String, lang: String): Boolean {
        val id = WordsSrs.cardId(word, lang)
        return _cards.value.any { it.id == id }
    }

    /** Ajoute un mot ou met à jour sa réplique/sens s'il existe déjà sans réinitialiser ses révisions. */
    fun addWord(
        word: String,
        lang: String,
        sentence: String,
        sentenceTr: String = "",
        senses: List<String> = emptyList(),
        title: String = "",
        mediaKey: String = "",
        timeSec: Double = 0.0,
        nowMs: Long,
    ): WordCard {
        val clean = WordsSrs.lookupForm(word).ifBlank { word.trim() }
        val id = WordsSrs.cardId(clean, lang)
        val current = _cards.value
        val existing = current.firstOrNull { it.id == id }
        val card = if (existing != null) {
            existing.copy(
                sentence = sentence,
                sentenceTr = sentenceTr.ifBlank { existing.sentenceTr },
                senses = senses.ifEmpty { existing.senses },
                title = title.ifBlank { existing.title },
                mediaKey = mediaKey.ifBlank { existing.mediaKey },
                timeSec = timeSec,
            )
        } else {
            WordCard(
                id = id,
                word = clean,
                lang = lang.ifBlank { "en" },
                sentence = sentence,
                sentenceTr = sentenceTr,
                senses = senses,
                title = title,
                mediaKey = mediaKey,
                timeSec = timeSec,
                addedMs = nowMs,
                srs = WordsSrs.newSrs(nowMs),
            )
        }
        save(current.filterNot { it.id == id } + card)
        return card
    }

    fun review(cardId: String, grade: ReviewGrade, nowMs: Long): WordCard? {
        val current = _cards.value
        val old = current.firstOrNull { it.id == cardId } ?: return null
        val updated = old.copy(srs = WordsSrs.schedule(old.srs, grade, nowMs))
        save(current.map { if (it.id == cardId) updated else it })
        return updated
    }

    fun delete(cardId: String) {
        val current = _cards.value
        val next = current.filterNot { it.id == cardId }
        if (next.size != current.size) save(next)
    }

    private fun load(): List<WordCard> = store.get(storageKey)?.let(WordsCodec::decode).orEmpty()

    private fun save(next: List<WordCard>) {
        _cards.value = next.sortedByDescending { it.addedMs }
        store.set(storageKey, WordsCodec.encode(_cards.value))
    }

    companion object {
        const val STORAGE_KEY = "laststream.karaoke.words.v1"
    }
}
