package app.laststream.core.repo

import app.laststream.core.model.PlayRequest
import app.laststream.core.model.SkipInfo
import app.laststream.core.model.SkipSegment
import app.laststream.core.model.SubtitleFile

/**
 * Données du lecteur complet (apps/web/src/player) : repères de saut de lastAddon (`/lt/skip`), envoi des repères posés à
 * la main, sous-titres externes (OpenSubtitles) et leur texte (recherche dans les dialogues, karaoké, chapitres).
 * Implémentations : réelle (`core.data.RealPlaybackRepository`) et démo (`DemoGraph`). Défaut : rien de connu.
 */
interface PlaybackRepository {
    /** Repères de saut d'un épisode ou d'un film ; vide si inconnus (jamais d'exception pour une simple absence). */
    suspend fun skipInfo(request: PlayRequest): SkipInfo = SkipInfo()

    /** Envoie un repère posé à la main à lastAddon (partage avec la communauté). */
    suspend fun submitSkip(request: PlayRequest, segment: SkipSegment, durationSec: Double): Result<Unit> =
        Result.failure(UnsupportedOperationException("skip"))

    /** Sous-titres externes du titre, langue préférée [language] d'abord ; [filename] aide à choisir la bonne release. */
    suspend fun externalSubtitles(request: PlayRequest, language: String, filename: String? = null): List<SubtitleFile> = emptyList()

    /** Texte d'un sous-titre externe (SRT, WebVTT), téléchargé par l'appareil. */
    suspend fun subtitleText(file: SubtitleFile): String = ""
}
