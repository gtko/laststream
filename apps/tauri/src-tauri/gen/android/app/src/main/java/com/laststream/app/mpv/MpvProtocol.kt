package com.laststream.app.mpv

import org.json.JSONArray
import org.json.JSONObject

/**
 * Protocole du lecteur mpv, côté Android : le même que la coque PC (`src/laststream_app/laststream_player/protocol.rs`),
 * pour que la page (apps/web/src/player/engines.js, MpvEngine) pilote mpv de la même façon sur PC et sur Android.
 *
 * Appels reçus `[méthode, paramètre]` :
 * - `mpv-observe-prop nom`, `mpv-set-prop [nom, valeur]` : seulement les propriétés de [PROPERTIES] ;
 * - `mpv-command [commande, …]` : `stop`, `loadfile`, `sub-add`, `sub-remove` (voir [parseCommand]) ;
 * - `mpv-frame {id, maxWidth}` : image affichée (« Qui est à l'écran ? », floutage, chapitres) ;
 * - `win-set-visibility {fullscreen}`, `win-set-pip {pip}` : plein écran (barres système masquées) et image dans l'image.
 * Fonctions pures, testées (MpvProtocolTest).
 */
object MpvProtocol {
    enum class Kind { FLAG, INT, DOUBLE, TEXT }

    /** Seules propriétés que la page peut lire ou régler, avec leur format de lecture (liste de la coque PC). */
    val PROPERTIES: Map<String, Kind> = linkedMapOf(
        "pause" to Kind.FLAG, "paused-for-cache" to Kind.FLAG, "seeking" to Kind.FLAG, "eof-reached" to Kind.FLAG,
        "time-pos" to Kind.DOUBLE, "duration" to Kind.DOUBLE, "speed" to Kind.DOUBLE, "cache-buffering-state" to Kind.DOUBLE,
        "demuxer-cache-time" to Kind.DOUBLE,
        "volume" to Kind.DOUBLE, "mute" to Kind.DOUBLE, "af" to Kind.TEXT,
        "aid" to Kind.INT, "vid" to Kind.INT, "sid" to Kind.INT, "secondary-sid" to Kind.INT, "track-list" to Kind.TEXT,
        "alang" to Kind.TEXT, "slang" to Kind.TEXT,
        "sub-delay" to Kind.DOUBLE, "sub-scale" to Kind.DOUBLE, "sub-pos" to Kind.DOUBLE, "sub-ass-override" to Kind.TEXT,
        "sub-color" to Kind.TEXT, "sub-back-color" to Kind.TEXT, "sub-border-color" to Kind.TEXT,
        "sub-text" to Kind.TEXT, "secondary-sub-text" to Kind.TEXT, "sub-visibility" to Kind.FLAG, "secondary-sub-visibility" to Kind.FLAG,
        "keepaspect" to Kind.FLAG, "panscan" to Kind.DOUBLE,
        "video-margin-ratio-left" to Kind.DOUBLE, "video-margin-ratio-right" to Kind.DOUBLE,
        "video-margin-ratio-top" to Kind.DOUBLE, "video-margin-ratio-bottom" to Kind.DOUBLE,
        "video-params" to Kind.TEXT, "vf" to Kind.TEXT, "hwdec" to Kind.TEXT,
        "metadata" to Kind.TEXT, "path" to Kind.TEXT, "mpv-version" to Kind.TEXT, "ffmpeg-version" to Kind.TEXT,
        // Mémoire tampon (réglage « Mémoire tampon » de la page, envoyé avant chaque loadfile).
        "cache" to Kind.TEXT, "cache-secs" to Kind.TEXT, "cache-pause-wait" to Kind.TEXT, "demuxer-readahead-secs" to Kind.TEXT,
        "demuxer-max-bytes" to Kind.TEXT, "demuxer-max-back-bytes" to Kind.TEXT,
    )

    /**
     * Tampon de lecture plafonné selon la mémoire de l'appareil : sur une box de 2 Go, le réglage « Grand » (512 Mio d'avance)
     * faisait tuer l'app par le système. Moins de 3 Go : 48 Mio devant, 16 Mio derrière, reprise à 1,5 s ; moins de 4 Go : 128 / 32 Mio.
     * Rend la valeur à donner à mpv (inchangée si elle est déjà sous le plafond, illisible ou sans rapport).
     */
    fun capBuffer(name: String, value: String, totalMemBytes: Long): String {
        val gib = 1024L * 1024 * 1024
        val mib = 1024L * 1024
        if (totalMemBytes <= 0 || totalMemBytes >= 4 * gib) return value
        if (name == "cache-pause-wait" && totalMemBytes < 3 * gib) {
            val secs = value.trim().toDoubleOrNull() ?: return value
            return if (secs > LOW_MEM_PAUSE_WAIT_SECS) LOW_MEM_PAUSE_WAIT_SECS.toString() else value
        }
        val cap = when (name) {
            "demuxer-max-bytes" -> if (totalMemBytes < 3 * gib) 48 * mib else 128 * mib
            "demuxer-max-back-bytes" -> if (totalMemBytes < 3 * gib) 16 * mib else 32 * mib
            else -> return value
        }
        val bytes = parseBytes(value) ?: return value
        return if (bytes > cap) cap.toString() else value
    }

    const val LOW_MEM_BYTES = 3L * 1024 * 1024 * 1024
    const val LOW_MEM_PAUSE_WAIT_SECS = 1.5
    const val LOW_MEM_FRAME_MAX_WIDTH = 640

    /** Réduction dynamique du tampon sous pression mémoire (ComponentCallbacks2.TRIM_MEMORY_*). Null si aucun ajustement. */
    fun trimBufferBytes(level: Int, totalMemBytes: Long): Pair<Long, Long>? {
        val mib = 1024L * 1024
        val target = when {
            level >= 15 -> (8 * mib) to (4 * mib)   // RUNNING_CRITICAL / BACKGROUND / COMPLETE
            level >= 10 -> (16 * mib) to (8 * mib)  // RUNNING_LOW
            level >= 5 -> (24 * mib) to (8 * mib)   // RUNNING_MODERATE
            else -> return null
        }
        if (totalMemBytes <= 0 || totalMemBytes >= 4L * 1024 * 1024 * 1024) return target
        val maxFwd = if (totalMemBytes < LOW_MEM_BYTES) 48 * mib else 128 * mib
        val maxBack = if (totalMemBytes < LOW_MEM_BYTES) 16 * mib else 32 * mib
        return minOf(target.first, maxFwd) to minOf(target.second, maxBack)
    }

    /** Sortie vidéo mpv : `mediacodec_embed` (optionnel) ou `gpu` (par défaut, compatible libass/PGS). */
    fun videoOutput(useEmbed: Boolean): String = if (useEmbed) "mediacodec_embed" else "gpu"

    /** Décodage matériel zéro-copie d'abord (`mediacodec`), repli sur `mediacodec-copy` si la surface refuse. */
    fun hwdecFor(useEmbed: Boolean): String = if (useEmbed) "mediacodec" else "mediacodec,mediacodec-copy"

    /** Largeur max de capture d'image bornée à 640 px sous 3 Go pour éviter un pic mémoire Bitmap en JVM. */
    fun frameMaxWidth(requested: Int, totalMemBytes: Long): Int {
        val bounded = requested.coerceIn(64, FRAME_MAX_WIDTH)
        return if (totalMemBytes in 1 until LOW_MEM_BYTES) minOf(bounded, LOW_MEM_FRAME_MAX_WIDTH) else bounded
    }

    /** Facteur `BitmapFactory.Options.inSampleSize` (puissance de 2) pour décoder directement à la taille cible. */
    fun sampleSizeFor(srcWidth: Int, srcHeight: Int, targetMaxWidth: Int): Int {
        if (srcWidth <= 0 || srcHeight <= 0 || targetMaxWidth <= 0 || srcWidth <= targetMaxWidth) return 1
        var sample = 1
        while (srcWidth / (sample * 2) >= targetMaxWidth) sample *= 2
        return sample
    }

    /**
     * Options mpv pour Android TV (GPU Mali-G31 MP2 / 4× Cortex-A55 / 2 Go) : rendu GPU minimal, sonde démuxeur rapide,
     * pause tampon courte (1,5 s), 3 fils de décodage logiciel de secours, sous-titres non fusionnés, audio sûr.
     */
    val TV_FAST_OPTIONS: List<Pair<String, String>> = listOf(
        "gpu-dumb-mode" to "yes",
        "scale" to "bilinear", "dscale" to "bilinear", "cscale" to "bilinear",
        "correct-downscaling" to "no", "linear-downscaling" to "no", "sigmoid-upscaling" to "no",
        "dither-depth" to "no", "deband" to "no", "interpolation" to "no", "hdr-compute-peak" to "no",
        "vd-lavc-fast" to "yes", "vd-lavc-skiploopfilter" to "nonref", "vd-lavc-threads" to "3",
        "demuxer-lavf-probesize" to "1048576", "demuxer-lavf-analyzeduration" to "1",
        "cache-pause-initial" to "yes", "cache-pause-wait" to LOW_MEM_PAUSE_WAIT_SECS.toString(),
        "audio-channels" to "auto-safe", "blend-subtitles" to "no",
    )

    /** « 512MiB », « 1GiB », « 150000000 » → octets ; null si illisible. */
    fun parseBytes(value: String): Long? {
        val m = Regex("""^\s*(\d+(?:\.\d+)?)\s*([KMG]i?B?)?\s*$""", RegexOption.IGNORE_CASE).find(value) ?: return null
        val n = m.groupValues[1].toDoubleOrNull() ?: return null
        val unit = when (m.groupValues[2].uppercase().firstOrNull()) {
            'K' -> 1024.0
            'M' -> 1024.0 * 1024
            'G' -> 1024.0 * 1024 * 1024
            else -> 1.0
        }
        return (n * unit).toLong()
    }

    /** Propriétés texte dont mpv renvoie du JSON : la page les reçoit déjà décodées. */
    val JSON_PROPERTIES = setOf("track-list", "video-params", "metadata")

    /** Mode nuit (LAST-1683) : même filtre que la coque PC. */
    const val NIGHT_AUDIO_FILTER = "lavfi=[acompressor=threshold=0.03:ratio=8:attack=5:release=300:makeup=4,dynaudnorm=f=250:g=15:p=0.9:m=8]"

    /** Largeur maximale d'une image rendue à la page. */
    const val FRAME_MAX_WIDTH = 1920

    sealed class Call {
        data class Observe(val name: String, val kind: Kind) : Call()
        /** `value` : Boolean, Double ou String. */
        data class Set(val name: String, val value: Any) : Call()
        data class Command(val args: List<String>) : Call() {
            /** `stop` ou `loadfile` : le média change (numéro de chargement, image d'attente). */
            val changesMedia: Boolean get() = args[0] == "stop" || args[0] == "loadfile"
            val opensFile: Boolean get() = args[0] == "loadfile"
            val isSubtitle: Boolean get() = args[0] == "sub-add" || args[0] == "sub-remove"
        }
        data class Frame(val id: Long, val maxWidth: Int) : Call()
        data class Fullscreen(val on: Boolean) : Call()
        data class Pip(val on: Boolean) : Call()
        /** Accepté sans effet (traitement GPU NVIDIA, déplacement de fenêtre…). */
        object Ignored : Call()
    }

    /** Décode `[méthode, paramètre]` ; null si l'appel est refusé. */
    fun parse(raw: String): Call? {
        val msg = try { JSONArray(raw) } catch (_: Exception) { return null }
        if (msg.length() < 1) return null
        val method = msg.opt(0) as? String ?: return null
        val param = if (msg.length() > 1) msg.opt(1) else null
        return when (method) {
            "mpv-observe-prop" -> {
                val name = param as? String ?: return null
                val kind = PROPERTIES[name] ?: return null
                Call.Observe(name, kind)
            }
            "mpv-set-prop" -> {
                val pair = param as? JSONArray ?: return null
                if (pair.length() != 2) return null
                val name = pair.opt(0) as? String ?: return null
                if (!PROPERTIES.containsKey(name)) return null
                val value = settingOf(pair.opt(1)) ?: return null
                if (name == "af") Call.Set(name, audioFilter(value) ?: return null) else Call.Set(name, value)
            }
            "mpv-command" -> {
                val list = param as? JSONArray ?: return null
                val words = (0 until list.length()).map { list.opt(it) as? String ?: return null }
                parseCommand(words)?.let { Call.Command(it) }
            }
            "mpv-frame" -> {
                val o = param as? JSONObject ?: return null
                if (!o.has("id")) return null
                val id = o.optLong("id", -1)
                if (id < 0) return null
                val w = o.optInt("maxWidth", FRAME_MAX_WIDTH).coerceIn(64, FRAME_MAX_WIDTH)
                Call.Frame(id, w)
            }
            "win-set-visibility" -> {
                val o = param as? JSONObject ?: return null
                if (!o.has("fullscreen")) Call.Ignored else Call.Fullscreen(o.optBoolean("fullscreen"))
            }
            "win-set-pip" -> {
                val o = param as? JSONObject ?: return null
                Call.Pip(o.optBoolean("pip"))
            }
            "mpv-set-gpu-video-processing", "win-drag", "app-ready", "player-set-backend" -> Call.Ignored
            else -> null
        }
    }

    private fun settingOf(v: Any?): Any? = when (v) {
        is Boolean -> v
        is Number -> v.toDouble().takeIf { it.isFinite() }
        is String -> v
        else -> null
    }

    /** `night` ou `""` ; tout autre filtre est refusé (un filtre lavfi libre pourrait lire des fichiers). */
    private fun audioFilter(v: Any): String? = when (v) {
        "night" -> NIGHT_AUDIO_FILTER
        "" -> ""
        else -> null
    }

    private fun startSeconds(option: String): Double? {
        val s = option.removePrefix("start=+").takeIf { it != option }?.toDoubleOrNull() ?: return null
        return s.takeIf { it.isFinite() && it >= 0 }
    }

    /** Adresse de média acceptée : réseau ou fichier local, jamais une option déguisée. */
    private fun mediaUrl(u: String): Boolean {
        val l = u.lowercase()
        return !u.startsWith("-") && (l.startsWith("http://") || l.startsWith("https://") || l.startsWith("file://") || l.startsWith("/") ||
            l.startsWith("content://") || l.startsWith("rtsp://") || l.startsWith("rtmp://"))
    }

    /** Arguments mpv d'une commande acceptée (forme normalisée, celle de la coque PC) ; null si refusée. */
    fun parseCommand(w: List<String>): List<String>? = when {
        w == listOf("stop") -> w
        w.size == 2 && w[0] == "loadfile" && mediaUrl(w[1]) -> w
        w.size == 4 && w[0] == "loadfile" && w[2] == "replace" && mediaUrl(w[1]) ->
            startSeconds(w[3])?.let { listOf("loadfile", w[1], "replace", "-1", "start=+${fmt(it)}") }
        w.size == 5 && w[0] == "loadfile" && w[2] == "replace" && w[3] == "-1" && mediaUrl(w[1]) ->
            startSeconds(w[4])?.let { listOf("loadfile", w[1], "replace", "-1", "start=+${fmt(it)}") }
        w.size == 5 && w[0] == "sub-add" && w[2] == "auto" && mediaUrl(w[1]) -> w
        w.size == 2 && w[0] == "sub-remove" && (w[1].toLongOrNull() ?: 0L) > 0L -> w
        else -> null
    }

    private fun fmt(d: Double): String = if (d == Math.floor(d) && d < 1e15) d.toLong().toString() else d.toString()

    // ---------- Signaux émis ----------

    /** Valeur d'une propriété pour la page : JSON décodé pour les propriétés JSON ; null si illisible. */
    fun propValue(name: String, raw: Any?): Any? = when {
        raw == null -> JSONObject.NULL
        raw is String && name in JSON_PROPERTIES -> try {
            val t = raw.trim()
            if (t.startsWith("[")) JSONArray(t) else if (t.startsWith("{")) JSONObject(t) else JSONObject.NULL
        } catch (_: Exception) { null }
        raw is Double -> raw.takeIf { it.isFinite() }
        else -> raw
    }

    fun endReason(reason: Int): String = when (reason) {
        0 -> "eof"
        2 -> "stop"
        3 -> "quit"
        4 -> "error"
        5 -> "redirect"
        else -> "other"
    }

    /**
     * Raison de fin de fichier (codes de mpv : 0 eof, 2 stop, 4 error), déduite de l'état : fichier jamais ouvert → erreur ;
     * fin atteinte (`eof-reached`, ou position à moins de 2 s de la durée) → eof ; sinon arrêt (stop ou remplacement par loadfile).
     */
    fun endReasonOf(loaded: Boolean, eofReached: Boolean, pos: Double, duration: Double): Int = when {
        !loaded -> 4
        eofReached || (duration > 0 && pos >= duration - 2) -> 0
        else -> 2
    }

    /** Charge de `mpv-event-ended`. */
    fun ended(reason: Int): JSONObject {
        val o = JSONObject().put("reason", endReason(reason))
        if (reason == 4) o.put("error", JSONObject().put("message", "Unknown error").put("critical", false))
        return o
    }

    /** Réduction d'une image à `maxWidth` au plus, jamais agrandie. */
    fun scaledSize(w: Int, h: Int, maxWidth: Int): Pair<Int, Int> {
        if (w <= 0 || h <= 0) return 0 to 0
        if (w <= maxWidth) return w to h
        val nh = Math.max(1, Math.round(h.toDouble() * maxWidth / w).toInt())
        return maxWidth to nh
    }

    /** Propriétés trop bavardes (une valeur par image) : au plus une émission tous les `ms`. */
    fun throttleMs(name: String): Long = when (name) {
        "time-pos" -> 200L
        "demuxer-cache-time", "cache-buffering-state" -> 1000L
        else -> 0L
    }
}
