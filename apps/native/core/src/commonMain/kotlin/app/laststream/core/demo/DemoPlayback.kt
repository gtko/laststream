package app.laststream.core.demo

import app.laststream.core.model.PlayRequest
import app.laststream.core.model.SkipInfo
import app.laststream.core.model.SkipKind
import app.laststream.core.model.SkipSegment
import app.laststream.core.model.SubtitleFile
import app.laststream.core.model.WhoAiActor
import app.laststream.core.model.WhoAiAnswer
import app.laststream.core.model.WhoAiCharacter
import app.laststream.core.model.WhoAiOtherRole
import app.laststream.core.model.WhoAiRequest
import app.laststream.core.repo.PlaybackRepository

/**
 * Lecteur complet en mode démo : intro et générique connus, deux sous-titres (français et anglais, mêmes instants) qui
 * servent à la recherche dans les dialogues, au karaoké (traduction dessous) et aux chapitres automatiques.
 */
object DemoPlayback : PlaybackRepository {
    private val submitted = mutableListOf<SkipSegment>()

    /** Repères envoyés pendant la session (pour vérifier l'outil « Marquer » en démo). */
    val sent: List<SkipSegment> get() = submitted.toList()

    override suspend fun skipInfo(request: PlayRequest) = SkipInfo(
        listOf(
            SkipSegment(SkipKind.Intro, 12.0, 38.0, confidence = 0.9),
            SkipSegment(SkipKind.Credits, 540.0, 596.0, confidence = 0.95),
        ),
    )

    override suspend fun submitSkip(request: PlayRequest, segment: SkipSegment, durationSec: Double): Result<Unit> {
        submitted += segment
        return Result.success(Unit)
    }

    override suspend fun externalSubtitles(request: PlayRequest, language: String, filename: String?) = listOf(
        SubtitleFile("demo:fr", "demo://sous-titres/fr.srt", "fr", "Français", "Demo.1080p", hashMatch = true, source = "demo"),
        SubtitleFile("demo:en", "demo://sous-titres/en.srt", "en", "English", "Demo.1080p", source = "demo"),
    ).sortedBy { if (it.language == language) 0 else 1 }

    override suspend fun subtitleText(file: SubtitleFile): String = if (file.language == "en") EN else FR

    override suspend fun askWhoAi(request: WhoAiRequest): Result<WhoAiAnswer> {
        val lead = request.cast.firstOrNull()
        val name = lead?.name ?: "Acteur principal"
        val role = lead?.role?.ifBlank { null } ?: "Personnage principal"
        return Result.success(
            WhoAiAnswer(
                ok = true,
                intro = "Sur cette image apparaît $name dans le rôle de $role.",
                actor = WhoAiActor(id = lead?.id, name = name, note = "Membre principal du casting", age = 38, birthday = "1988-04-12"),
                character = WhoAiCharacter(name = role, note = "Rôle clé de la scène"),
                otherRole = WhoAiOtherRole(title = "Les Gardiens du phare", year = 2023),
                trivia = listOf("Scène tournée en lumière naturelle en une seule prise."),
                model = "google/gemini-4-hydrogen",
            ),
        )
    }

    private val FR = """
        1
        00:00:41,000 --> 00:00:44,500
        Quelle belle matinée dans la forêt !

        2
        00:00:46,000 --> 00:00:49,000
        Regarde ce papillon, il est magnifique.

        3
        00:02:10,000 --> 00:02:13,000
        Qui a lancé cette pomme ?

        4
        00:04:05,000 --> 00:04:08,500
        Ces trois-là vont le regretter.

        5
        00:07:30,000 --> 00:07:33,000
        Le piège est prêt, cachons-nous.
    """.trimIndent()

    private val EN = """
        1
        00:00:41,000 --> 00:00:44,500
        What a beautiful morning in the forest!

        2
        00:00:46,000 --> 00:00:49,000
        Look at that butterfly, it is gorgeous.

        3
        00:02:10,000 --> 00:02:13,000
        Who threw that apple?

        4
        00:04:05,000 --> 00:04:08,500
        Those three are going to regret it.

        5
        00:07:30,000 --> 00:07:33,000
        The trap is ready, let us hide.
    """.trimIndent()
}
