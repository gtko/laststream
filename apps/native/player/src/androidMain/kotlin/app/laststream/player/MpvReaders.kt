package app.laststream.player

import dev.jdtech.mpv.MPVLib
import dev.jdtech.mpv.MPVLib.MpvFormat

/** Lectures de propriétés de mpv par leurs sous-propriétés (pas de JSON à analyser), sur le fil `mpv-cmd`. */
internal object MpvReaders {
    /** Propriétés suivies, une fois par instance mpv (l'instance est réutilisée d'un lecteur à l'autre). */
    fun observeAll(m: MPVLib) {
        m.observeProperty("time-pos", MpvFormat.MPV_FORMAT_DOUBLE)
        m.observeProperty("duration", MpvFormat.MPV_FORMAT_DOUBLE)
        m.observeProperty("demuxer-cache-duration", MpvFormat.MPV_FORMAT_DOUBLE)
        m.observeProperty("speed", MpvFormat.MPV_FORMAT_DOUBLE)
        m.observeProperty("volume", MpvFormat.MPV_FORMAT_DOUBLE)
        m.observeProperty("pause", MpvFormat.MPV_FORMAT_FLAG)
        m.observeProperty("paused-for-cache", MpvFormat.MPV_FORMAT_FLAG)
        m.observeProperty("seeking", MpvFormat.MPV_FORMAT_FLAG)
        m.observeProperty("mute", MpvFormat.MPV_FORMAT_FLAG)
        m.observeProperty("idle-active", MpvFormat.MPV_FORMAT_FLAG)
        m.observeProperty("track-list", MpvFormat.MPV_FORMAT_NONE)
        m.observeProperty("chapter-list", MpvFormat.MPV_FORMAT_NONE)
        m.observeProperty("video-params/dw", MpvFormat.MPV_FORMAT_INT64)
        m.observeProperty("video-params/dh", MpvFormat.MPV_FORMAT_INT64)
    }

    /** Pistes du fichier (`track-list/N/…`). */
    fun tracks(m: MPVLib): List<Track> {
        val n = m.getPropertyInt("track-list/count") ?: 0
        return (0 until n).mapNotNull { i -> track(m, "track-list/$i/") }
    }

    private fun track(m: MPVLib, p: String): Track? {
        val kind = when (m.getPropertyString(p + "type")) {
            "audio" -> TrackKind.Audio
            "sub" -> TrackKind.Subtitle
            "video" -> TrackKind.Video
            else -> null
        } ?: return null
        val id = m.getPropertyInt(p + "id") ?: return null
        return Track(
            id = id,
            kind = kind,
            title = m.getPropertyString(p + "title"),
            language = m.getPropertyString(p + "lang"),
            codec = m.getPropertyString(p + "codec"),
            default = m.getPropertyBoolean(p + "default") == true,
            forced = m.getPropertyBoolean(p + "forced") == true,
            external = m.getPropertyBoolean(p + "external") == true,
            selected = m.getPropertyBoolean(p + "selected") == true,
        )
    }

    /** Chapitres nommés du fichier (`chapter-list/N/title`, `…/time`), triés. */
    fun chapters(m: MPVLib): List<MediaChapter> {
        val n = m.getPropertyInt("chapter-list/count") ?: 0
        return (0 until n).mapNotNull { i ->
            val time = m.getPropertyDouble("chapter-list/$i/time")?.takeIf { it.isFinite() && it >= 0 } ?: return@mapNotNull null
            MediaChapter(m.getPropertyString("chapter-list/$i/title").orEmpty().trim(), time)
        }.sortedBy { it.startSec }
    }
}

/** Fonctions du lecteur complet prises en charge par libmpv d'Android (même jeu que le bureau). */
internal fun PlayerCapabilities.withPlayerFeatures() = copy(
    nightAudio = true,
    pictureModes = setOf(PictureMode.Film, PictureMode.Anime),
    clips = true,
    subtitleSync = true,
)
