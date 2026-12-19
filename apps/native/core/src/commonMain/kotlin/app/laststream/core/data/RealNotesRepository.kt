package app.laststream.core.data

import app.laststream.core.api.ApiException
import app.laststream.core.api.FriendNotesDto
import app.laststream.core.api.NoteHeatmapDto
import app.laststream.core.api.NoteReplyDto
import app.laststream.core.api.NoteWriteDto
import app.laststream.core.data.SocialHttp.Companion.seg
import app.laststream.core.model.FriendNote
import app.laststream.core.model.MediaType
import app.laststream.core.model.NoteRules
import app.laststream.core.model.NoteTarget
import app.laststream.core.repo.TimelineNotesRepository
import io.ktor.http.HttpMethod

/** Notes horodatées du lecteur (`/user/social/notes`, socialV2Api.ts du web) au nom du profil actif. */
class RealNotesRepository(private val http: SocialHttp) : TimelineNotesRepository {
    override suspend fun notes(target: NoteTarget): List<FriendNote> =
        http.read("/notes?" + query(target), FriendNotesDto.serializer()).notes.map { it.toNote() }.sortedBy { it.positionSec }

    override suspend fun post(target: NoteTarget, positionSec: Double, emoji: Boolean, body: String): Result<FriendNote> = runCatching {
        val text = NoteRules.clean(body, emoji) ?: throw ApiException("invalid_body", 400)
        val dto = NoteWriteDto(wire(target.type), tmdbId(target), target.season, target.episode, positionSec.coerceAtLeast(0.0), if (emoji) "emoji" else "text", text)
        http.write("/notes", NoteReplyDto.serializer(), HttpMethod.Post, http.encode(NoteWriteDto.serializer(), dto)).note.toNote()
    }.rethrowCancellation()

    override suspend fun delete(id: String): Result<Unit> = http.command("/notes/${seg(id)}", HttpMethod.Delete)

    override suspend fun heatmap(target: NoteTarget, buckets: Int): List<Int> =
        http.read("/notes/heatmap?" + query(target) + "&buckets=" + buckets.coerceIn(1, MAX_BUCKETS), NoteHeatmapDto.serializer()).buckets

    private fun tmdbId(t: NoteTarget): Long = t.tmdbId.toLongOrNull() ?: throw ApiException("invalid_media", 400)

    private fun query(t: NoteTarget): String = listOfNotNull(
        "type=" + wire(t.type), "tmdbId=" + tmdbId(t), t.season?.let { "season=$it" }, t.episode?.let { "episode=$it" },
    ).joinToString("&")

    private fun wire(type: MediaType): String = if (type == MediaType.Series) "series" else "movie"

    private companion object {
        const val MAX_BUCKETS = 200
    }
}
