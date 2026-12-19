package app.laststream.core.demo

import app.laststream.core.model.FriendNote
import app.laststream.core.model.HeatRules
import app.laststream.core.model.NoteRules
import app.laststream.core.model.NoteTarget
import app.laststream.core.repo.TimelineNotesRepository

/**
 * Notes horodatées de la démo : quelques réactions d'amis sur chaque titre (emoji et texte), puis celles posées pendant la
 * séance, gardées en mémoire par titre.
 */
class DemoNotesRepository(private val clock: () -> Long) : TimelineNotesRepository {
    private val mine = mutableMapOf<NoteTarget, MutableList<FriendNote>>()
    private var seq = 0

    private fun friends(t: NoteTarget): List<FriendNote> {
        val at = clock() - 3_600_000L
        return listOf(
            FriendNote("d-${t.tmdbId}-1", "Camille", "#7C5CFF", 42.0, true, "😂", at, authorPid = "f1"),
            FriendNote("d-${t.tmdbId}-2", "Léo", "#19C3A6", 95.0, false, "Cette musique 🔥", at, authorPid = "f2"),
            FriendNote("d-${t.tmdbId}-3", "Camille", "#7C5CFF", 312.0, true, "😮", at, authorPid = "f1"),
        )
    }

    override suspend fun notes(target: NoteTarget): List<FriendNote> = (friends(target) + mine[target].orEmpty()).sortedBy { it.positionSec }

    override suspend fun post(target: NoteTarget, positionSec: Double, emoji: Boolean, body: String): Result<FriendNote> {
        val text = NoteRules.clean(body, emoji) ?: return Result.failure(IllegalArgumentException("invalid_body"))
        val note = FriendNote("me-${++seq}", "Moi", "#FF6B5B", positionSec.coerceAtLeast(0.0), emoji, text, clock(), authorPid = "p1")
        mine.getOrPut(target) { mutableListOf() } += note
        return Result.success(note)
    }

    /** Carte de la démo : les notes du titre réparties sur la plus grande position connue (comme services/core sans durée). */
    override suspend fun heatmap(target: NoteTarget, buckets: Int): List<Int> {
        val pos = notes(target).map { it.positionSec }
        return HeatRules.buckets(pos, (pos.maxOrNull() ?: 0.0) + 1.0, buckets)
    }

    override suspend fun delete(id: String): Result<Unit> {
        val list = mine.values.firstOrNull { l -> l.any { it.id == id } } ?: return Result.failure(NoSuchElementException("note_not_found"))
        list.removeAll { it.id == id }
        return Result.success(Unit)
    }
}
