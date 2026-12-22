package app.laststream.player

import kotlin.math.roundToLong

/**
 * Réglages de mpv communs aux deux moteurs (Android et bureau) pour les fonctions du lecteur complet : mode nuit, image
 * améliorée, synchro des sous-titres, extrait vidéo. Logique pure, testée (commonTest) : les deux moteurs envoient
 * exactement les mêmes valeurs, seule la façon de les envoyer change (JNA ou MPVLib).
 */
object PlayerFx {
    /**
     * Mode nuit (même filtre que la coque Tauri, `protocol.rs`) : compresseur franc puis normalisation dynamique ; un écart
     * calme / fort de plus de 20 dB tombe à quelques dB.
     */
    const val NIGHT_AUDIO_FILTER =
        "lavfi=[acompressor=threshold=0.03:ratio=8:attack=5:release=300:makeup=4,dynaudnorm=f=250:g=15:p=0.9:m=8]"

    /** Longueur d'un extrait (« clip de 15 s »). */
    const val CLIP_SECONDS = 15.0

    /** Valeur de la propriété `af`. */
    fun audioFilter(night: Boolean): String = if (night) NIGHT_AUDIO_FILTER else ""

    /**
     * Profil d'image en filtre vidéo (`vf`), pour un rendu logiciel (bureau : API de rendu SW, où les shaders GLSL ne
     * s'appliquent pas). Film : débruitage léger, netteté adaptative (CAS) et couleurs un peu ravivées ; animation :
     * suppression des aplats en escalier (deband) et traits plus nets.
     */
    fun softwarePictureFilter(mode: PictureMode): String = when (mode) {
        PictureMode.Off -> ""
        PictureMode.Film -> "lavfi=[hqdn3d=1.2:1.2:4:4,cas=0.35,eq=saturation=1.08:contrast=1.03]"
        PictureMode.Anime -> "lavfi=[deband,cas=0.5]"
    }

    /**
     * Profil d'image en propriétés de la sortie vidéo GPU (Android : `vo=gpu`, décodage matériel direct conservé, aucun
     * filtre logiciel) : deband de mpv, couleurs et contraste. Chaque profil repose toutes les propriétés qu'il touche.
     */
    fun gpuPictureProperties(mode: PictureMode): List<Pair<String, String>> = when (mode) {
        PictureMode.Off -> listOf("deband" to "no", "saturation" to "0", "contrast" to "0")
        PictureMode.Film -> listOf("deband" to "yes", "saturation" to "8", "contrast" to "3")
        PictureMode.Anime -> listOf("deband" to "yes", "saturation" to "5", "contrast" to "0")
    }

    /** Décalage des sous-titres borné à ±10 min, arrondi au millième. */
    fun subtitleDelay(sec: Double): String = seconds(if (sec.isFinite()) sec.coerceIn(-600.0, 600.0) else 0.0)

    /** Rapport de vitesse des sous-titres borné à [0,5 ; 2]. */
    fun subtitleSpeed(ratio: Double): String = seconds(if (ratio.isFinite() && ratio > 0) ratio.coerceIn(0.5, 2.0) else 1.0)

    /**
     * Plage d'un extrait qui finit à [positionSec] (ce qu'on vient de voir) et dure [length] secondes, sans sortir de
     * [0, durationSec] (durée 0 : inconnue, non bornée). Null si la plage serait vide.
     */
    fun clipRange(positionSec: Double, durationSec: Double, length: Double = CLIP_SECONDS): Pair<Double, Double>? {
        if (!positionSec.isFinite() || !length.isFinite() || length <= 0) return null
        val end = if (durationSec > 0) positionSec.coerceIn(0.0, durationSec) else positionSec.coerceAtLeast(0.0)
        val start = (end - length).coerceAtLeast(0.0)
        return if (end - start < 1.0) null else start to end
    }

    /** Commande mpv qui écrit la plage du tampon dans un fichier (sans réencodage). */
    fun clipCommand(fromSec: Double, toSec: Double, path: String): List<String> =
        listOf("dump-cache", seconds(fromSec), seconds(toSec), path)

    /** Nom de fichier sûr pour un extrait : lettres, chiffres et tirets du titre, puis la position, en `.mkv`. */
    fun clipFileName(name: String, atSec: Double): String {
        val base = name.lowercase()
            .map { c -> if (c.isLetterOrDigit() && c.code < 128) c else '-' }
            .joinToString("")
            .split('-').filter { it.isNotEmpty() }.joinToString("-")
            .take(40)
            .ifEmpty { "extrait" }
        val at = if (atSec.isFinite()) atSec.coerceAtLeast(0.0).roundToLong() else 0L
        return "laststream-$base-${at}s.mkv"
    }

    /** Secondes au format de mpv (point décimal, trois décimales), sans dépendre de la langue de l'appareil. */
    fun seconds(v: Double): String {
        val ms = (v * 1000).roundToLong()
        val sign = if (ms < 0) "-" else ""
        val a = kotlin.math.abs(ms)
        return sign + (a / 1000).toString() + "." + (a % 1000).toString().padStart(3, '0')
    }

    /** Valeurs colorimétriques d'un préréglage Image (Standard, Cinéma, Vif, Nuit). */
    fun presetSettings(preset: PicturePreset): PictureSettings = when (preset) {
        PicturePreset.Standard -> PictureSettings(preset = PicturePreset.Standard)
        PicturePreset.Cinema -> PictureSettings(brightness = -4, contrast = 8, saturation = 6, gamma = -4, preset = PicturePreset.Cinema)
        PicturePreset.Vivid -> PictureSettings(brightness = 4, contrast = 14, saturation = 22, gamma = 2, preset = PicturePreset.Vivid)
        PicturePreset.Night -> PictureSettings(brightness = -12, contrast = -6, saturation = -10, gamma = -8, preset = PicturePreset.Night)
    }

    /** Propriétés mpv pour les réglages image manuels (`brightness`, `contrast`, `saturation`, `gamma`, `video-zoom`, `video-aspect-override`). */
    fun pictureProperties(s: PictureSettings): List<Pair<String, String>> = listOf(
        "brightness" to s.brightness.coerceIn(-100, 100).toString(),
        "contrast" to s.contrast.coerceIn(-100, 100).toString(),
        "saturation" to s.saturation.coerceIn(-100, 100).toString(),
        "gamma" to s.gamma.coerceIn(-100, 100).toString(),
        "video-zoom" to seconds(if (s.zoom.isFinite()) s.zoom.coerceIn(-0.5, 1.0) else 0.0),
        "video-aspect-override" to s.aspectOverride.mpvValue,
    )

    /**
     * Propriétés mpv d'un réglage [t]. [gpu] : sortie GPU (Android), le profil d'image passe par les propriétés de rendu ;
     * sinon (rendu logiciel du bureau) par un filtre vidéo de ffmpeg, les shaders GLSL ne s'y appliquant pas.
     */
    fun properties(t: Tuning, gpu: Boolean): List<Pair<String, String>> = when (t) {
        is Tuning.SubtitleDelay -> listOf("sub-delay" to subtitleDelay(t.sec))
        is Tuning.SubtitleSpeed -> listOf("sub-speed" to subtitleSpeed(t.ratio))
        is Tuning.SubtitleVisible -> listOf("sub-visibility" to if (t.visible) "yes" else "no")
        is Tuning.SecondSubtitle -> listOf("secondary-sid" to (t.id?.toString() ?: "no"))
        is Tuning.NightAudio -> listOf("af" to audioFilter(t.enabled))
        is Tuning.Picture -> if (gpu) gpuPictureProperties(t.mode) else listOf("vf" to softwarePictureFilter(t.mode))
        is Tuning.PictureAdjust -> pictureProperties(t.settings)
    }
}
