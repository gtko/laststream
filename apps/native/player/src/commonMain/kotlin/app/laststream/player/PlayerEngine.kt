package app.laststream.player

import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.StateFlow

// Contrat du lecteur, commun à Android (libmpv, fil « lecteur Android ») et au bureau (libmpv par JNA, fil « lecteur bureau »).
// Les deux implémentations doivent respecter ce contrat ; on peut y AJOUTER des membres avec une implémentation par défaut.

enum class TrackKind { Audio, Subtitle, Video }

data class Track(
    val id: Int,
    val kind: TrackKind,
    val title: String? = null,
    val language: String? = null,
    val codec: String? = null,
    val default: Boolean = false,
    val forced: Boolean = false,
    val external: Boolean = false,
    val selected: Boolean = false,
)

data class PlayerState(
    val positionSec: Double = 0.0,
    val durationSec: Double = 0.0,
    val paused: Boolean = true,
    val buffering: Boolean = false,
    /** Mémoire tampon disponible devant la position, en secondes. */
    val bufferedAheadSec: Double = 0.0,
    val volume: Int = 100,
    val muted: Boolean = false,
    val speed: Double = 1.0,
    val tracks: List<Track> = emptyList(),
    /** Première image affichée. */
    val started: Boolean = false,
    val videoWidth: Int = 0,
    val videoHeight: Int = 0,
    /** Chapitres nommés du fichier (MKV, MP4), dans l'ordre (ajout au contrat). */
    val chapters: List<MediaChapter> = emptyList(),
)

/** Chapitre du conteneur : titre (vide si le fichier n'en donne pas) et début en secondes. */
data class MediaChapter(val title: String, val startSec: Double)

/** Profil d'image (« image améliorée ») : aucun, film (débruitage, netteté, couleurs) ou animation (aplats, traits). */
enum class PictureMode { Off, Film, Anime }

/** Préréglage colorimétrique du panneau Image & Audio. */
enum class PicturePreset { Standard, Cinema, Vivid, Night }

/** Rapport d'aspect forcé (`video-aspect-override` de mpv). */
enum class AspectOverride(val mpvValue: String) {
    Auto("-1"),
    Ratio16x9("16:9"),
    Ratio4x3("4:3"),
    Ratio21x9("21:9"),
    Stretch("0"),
}

/**
 * Réglages d'image mpv : luminosité, contraste, saturation, gamma (`-100..100`), zoom (`-0.5..1.0`),
 * et rapport d'aspect forcé.
 */
data class PictureSettings(
    val brightness: Int = 0,
    val contrast: Int = 0,
    val saturation: Int = 0,
    val gamma: Int = 0,
    val zoom: Double = 0.0,
    val aspectOverride: AspectOverride = AspectOverride.Auto,
    val preset: PicturePreset = PicturePreset.Standard,
)

sealed interface PlayerEvent {
    data object Ended : PlayerEvent
    data class Error(val message: String) : PlayerEvent
}

/**
 * Ce que le lecteur sait faire sur cet appareil (ajout au contrat, valeurs par défaut prudentes).
 * Sert au choix de la source avant `load` : une box de 2 Go ne doit pas recevoir de 4K.
 */
data class PlayerCapabilities(
    /** Hauteur vidéo maximale conseillée (1080 sur un appareil de moins de 3 Go), 0 si aucun plafond connu. */
    val maxVideoHeight: Int = 0,
    /** Décodeurs vidéo matériels : "avc", "hevc", "vp9", "av1", "dolby-vision". Vide si inconnu. */
    val hardwareDecoders: Set<String> = emptySet(),
    /** [PlayerEngine.captureFrame] est pris en charge. */
    val frameCapture: Boolean = false,
    /** Mode nuit audio ([Tuning.NightAudio]) : compression de la dynamique. */
    val nightAudio: Boolean = false,
    /** Profils d'image proposés ([Tuning.Picture]) ; vide si aucun. */
    val pictureModes: Set<PictureMode> = emptySet(),
    /** Extrait vidéo ([PlayerEngine.saveClip]) tiré du tampon de lecture. */
    val clips: Boolean = false,
    /** Décalage, vitesse et masquage des sous-titres du moteur ([Tuning.SubtitleDelay]…). */
    val subtitleSync: Boolean = false,
)

/** Image affichée (sans sous-titres), en JPEG. Ajout au contrat. */
class VideoFrame(val width: Int, val height: Int, val jpeg: ByteArray) {
    companion object {
        /** Largeur envoyée à l'IA (`/lt/who-ai`) : son image tient sous [AI_MAX_BYTES] (60 000 caractères en base64). */
        const val AI_MAX_WIDTH = 640
        const val AI_MAX_BYTES = 42_000

        /** Image analysée sur l'appareil (visages) : jamais envoyée, donc nette. */
        const val LOCAL_MAX_BYTES = 900_000

        /** Poids maximal du JPEG d'une capture demandée à [maxWidth] pixels. */
        fun maxBytes(maxWidth: Int): Int = if (maxWidth <= AI_MAX_WIDTH) AI_MAX_BYTES else LOCAL_MAX_BYTES
    }
}

data class LoadOptions(
    val startSec: Double = 0.0,
    val headers: Map<String, String> = emptyMap(),
    /** Langues préférées (ISO 639-1/2), dans l'ordre. */
    val audioLanguages: List<String> = emptyList(),
    val subtitleLanguages: List<String> = emptyList(),
    /** Appareil modeste (TV < 3 Go) : réglages de rendu allégés. */
    val lowEnd: Boolean = false,
    /** Piste audio externe séparée (flux adaptatifs YouTube : vidéo MP4 + audio AAC/Opus). */
    val audioUrl: String? = null,
    /** Mémoire tampon choisie sur cet appareil (`player/bufferLevel.ts`). */
    val buffer: BufferLevel = BufferLevel.Standard,
)

/** Taille du tampon de lecture : octets d'avance et de retour, pause avant reprise (secondes). Une box la plafonne. */
enum class BufferLevel(val id: String, val aheadMib: Int, val backMib: Int, val pauseWaitSec: Int) {
    Standard("standard", 150, 50, 2),
    Large("large", 512, 64, 5),
    Max("max", 1024, 128, 10);

    companion object {
        fun of(id: String): BufferLevel = entries.firstOrNull { it.id == id } ?: Standard
    }
}

/** Réglages fins appliqués par [PlayerEngine.tune], une propriété du moteur à la fois. */
sealed interface Tuning {
    /** Décalage des sous-titres en secondes (positif : affichés plus tard). */
    data class SubtitleDelay(val sec: Double) : Tuning

    /** Rapport de vitesse des sous-titres (correction 25 ↔ 23,976 i/s), 1 par défaut. */
    data class SubtitleSpeed(val ratio: Double) : Tuning

    /** Affiche ou masque les sous-titres dessinés par le moteur (le mode karaoké les dessine lui-même). */
    data class SubtitleVisible(val visible: Boolean) : Tuning

    /** Second sous-titre, affiché en haut (mode apprentissage) ; null : aucun. */
    data class SecondSubtitle(val id: Int?) : Tuning

    /** Mode nuit : compresse la dynamique (dialogues audibles, explosions moins fortes). */
    data class NightAudio(val enabled: Boolean) : Tuning

    /** Profil d'image (« image améliorée »). */
    data class Picture(val mode: PictureMode) : Tuning

    /** Réglages colorimétriques, zoom et ratio d'aspect mpv. */
    data class PictureAdjust(val settings: PictureSettings) : Tuning
}

interface PlayerEngine {
    val state: StateFlow<PlayerState>
    val events: SharedFlow<PlayerEvent>
    fun load(url: String, options: LoadOptions = LoadOptions())
    fun setPaused(paused: Boolean)
    fun seek(sec: Double)
    fun seekRelative(deltaSec: Double) = seek((state.value.positionSec + deltaSec).coerceAtLeast(0.0))
    fun setVolume(volume: Int)
    fun setMuted(muted: Boolean)
    fun setSpeed(speed: Double)
    /** id = null pour désactiver (sous-titres). */
    fun selectTrack(kind: TrackKind, id: Int?)
    fun addExternalSubtitle(url: String, title: String? = null, language: String? = null)
    fun stop()
    fun release()

    /** Capacités de l'appareil (ajout au contrat, défaut : inconnues). */
    val capabilities: PlayerCapabilities get() = PlayerCapabilities()

    /**
     * Capture de l'image affichée, réduite à `maxWidth` pixels de large au plus (jamais agrandie) ; null si indisponible.
     * Ajout au contrat, défaut : non prise en charge. Ne bloque pas l'appelant (travail hors du fil principal).
     */
    suspend fun captureFrame(maxWidth: Int = 1280): VideoFrame? = null

    /**
     * Image affichée réduite à un carré de [size] pixels ARVB, pour l'analyse sur l'appareil plusieurs fois par seconde
     * (scènes sensibles) ; null si aucune image n'est lisible pour l'instant. Défaut : non prise en charge.
     */
    suspend fun sampleFrame(size: Int): IntArray? = null

    // ---------- Ajouts au contrat (lecteur complet), sans effet par défaut : voir [capabilities] ----------

    /** Réglage fin du rendu (sous-titres, mode nuit, image) : voir [Tuning] et [capabilities]. Défaut : sans effet. */
    fun tune(tuning: Tuning) {}

    /**
     * Enregistre l'extrait [fromSec]..[toSec] tiré du tampon de lecture (sans réencodage) dans un fichier du dossier
     * vidéo de l'appareil nommé d'après [name]. Renvoie le chemin du fichier écrit. Défaut : non pris en charge.
     */
    suspend fun saveClip(fromSec: Double, toSec: Double, name: String): Result<String> =
        Result.failure(UnsupportedOperationException("clip"))
}

expect fun createPlayerEngine(): PlayerEngine

/** Surface où l'image vidéo est dessinée, sous les commandes Compose. */
@Composable
expect fun VideoSurface(engine: PlayerEngine, modifier: Modifier = Modifier)
