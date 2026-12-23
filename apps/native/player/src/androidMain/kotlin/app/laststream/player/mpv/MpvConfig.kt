package app.laststream.player.mpv

import app.laststream.player.BufferLevel
import app.laststream.player.PlayerEvent

/**
 * Réglages de libmpv sur Android, repris du lecteur de l'app Tauri (MpvHost / MpvProtocol), mesurés sur une box Chromecast
 * Google TV 2 Go (Mali-G31 MP2, 4× Cortex-A55). Fonctions pures, sans dépendance Android : testées sur l'hôte (MpvConfigTest).
 */
internal object MpvConfig {
    private const val MIB = 1024L * 1024
    private const val GIB = 1024L * MIB

    /** Sous 3 Go : appareil modeste (tampon réduit, plafond 1080p, captures en 640 px). */
    const val LOW_MEM_BYTES = 3L * GIB
    const val LOW_MEM_PAUSE_WAIT_SECS = 1.5
    const val LOW_MEM_FRAME_MAX_WIDTH = 1280
    const val FRAME_MAX_WIDTH = 1920

    /** Appareil vu par le lecteur : mémoire totale (0 si inconnue) et téléviseur ou non. */
    data class Device(val totalMemBytes: Long, val tv: Boolean) {
        val lowMemory: Boolean get() = totalMemBytes in 1 until LOW_MEM_BYTES
        /** Rendu allégé : toute TV (GPU de box) et tout appareil de moins de 3 Go. */
        val lowEnd: Boolean get() = tv || lowMemory
    }

    /** Sortie vidéo : `gpu` garde les sous-titres libass/PGS et la capture d'image (pas `mediacodec_embed`). */
    const val VIDEO_OUTPUT = "gpu"

    /** Décodage matériel zéro copie (`mediacodec`, image rendue par AImageReader), repli sur `mediacodec-copy`. */
    const val HWDEC = "mediacodec,mediacodec-copy"

    /**
     * Rendu allégé (GPU de box Android TV) : mise à l'échelle bilinéaire, ni dither ni deband ni interpolation, décodage
     * logiciel de secours accéléré (`vd-lavc-fast`, `skiploopfilter=nonref`), sonde démuxeur courte, reprise tampon à 1,5 s.
     * Toutes sont aussi des propriétés : [LOW_END_OPTIONS] peut s'appliquer au chargement (`LoadOptions.lowEnd`).
     */
    val LOW_END_OPTIONS: List<Pair<String, String>> = listOf(
        "gpu-dumb-mode" to "yes",
        "scale" to "bilinear", "dscale" to "bilinear", "cscale" to "bilinear",
        "correct-downscaling" to "no", "linear-downscaling" to "no", "sigmoid-upscaling" to "no",
        "dither-depth" to "no", "deband" to "no", "interpolation" to "no", "hdr-compute-peak" to "no",
        "vd-lavc-fast" to "yes", "vd-lavc-skiploopfilter" to "nonref", "vd-lavc-threads" to "3",
        "demuxer-lavf-probesize" to "1048576", "demuxer-lavf-analyzeduration" to "1",
        "cache-pause-initial" to "yes", "cache-pause-wait" to LOW_MEM_PAUSE_WAIT_SECS.toString(),
        "audio-channels" to "auto-safe", "blend-subtitles" to "no",
    )

    /**
     * Options posées avant `mpv_initialize`. `caFile` : autorités du système réunies en PEM (null : TLS non vérifié, comme
     * l'ancien lecteur faute de mieux). `fonts` : polices des sous-titres (null : celles de libass par défaut).
     */
    fun initOptions(device: Device, caFile: String?, fonts: SubFonts.Selection?): List<Pair<String, String>> {
        val opts = mutableListOf(
            "config" to "no", "terminal" to "no", "msg-level" to "all=warn",
            "vo" to VIDEO_OUTPUT, "gpu-context" to "android", "opengl-es" to "yes",
            "hwdec" to HWDEC, "hwdec-codecs" to "all",
            "ao" to "audiotrack,opensles", "audio-client-name" to "Laststream",
            "input-default-bindings" to "no", "input-vo-keyboard" to "no", "osc" to "no",
            "keep-open" to "no", "save-position-on-quit" to "no", "idle" to "yes", "force-window" to "no",
            "network-timeout" to "30", "rtsp-transport" to "lavf",
            // %23% : syntaxe d'échappement de mpv (longueur de la valeur), la liste de codes contient des virgules.
            "stream-lavf-o" to "reconnect=1,reconnect_streamed=1,reconnect_on_network_error=1," +
                "reconnect_on_http_error=%23%408,429,500,502,503,504,reconnect_delay_max=15",
            "cache" to "yes", "cache-secs" to "3600", "demuxer-readahead-secs" to "3600",
            "demuxer-max-bytes" to bufferBytes(device.totalMemBytes).first,
            "demuxer-max-back-bytes" to bufferBytes(device.totalMemBytes).second,
            "cache-pause-wait" to capBuffer("cache-pause-wait", "5", device.totalMemBytes),
            "screenshot-format" to "jpg", "screenshot-jpeg-quality" to "85",
            "sub-visibility" to "yes", "sub-auto" to "no", "embeddedfonts" to "yes",
            // Les pistes sont choisies par TrackPicker au chargement du fichier : mpv n'active aucun sous-titre de lui-même.
            "sid" to "no",
        )
        if (device.lowEnd) opts += LOW_END_OPTIONS
        if (caFile != null) { opts += "tls-verify" to "yes"; opts += "tls-ca-file" to caFile } else opts += "tls-verify" to "no"
        if (fonts != null) opts += fonts.options()
        return opts
    }

    /** Tampon par défaut (devant, derrière) : 64 / 16 Mio, plafonnés selon la mémoire ([capBuffer]). */
    fun bufferBytes(totalMemBytes: Long): Pair<String, String> =
        capBuffer("demuxer-max-bytes", "${64 * MIB}", totalMemBytes) to capBuffer("demuxer-max-back-bytes", "${16 * MIB}", totalMemBytes)

    /** Tampon d'une lecture : 64 / 16 Mio au niveau standard (mémoire d'un mobile), celui du niveau choisi sinon, toujours plafonné. */
    fun bufferOptions(level: BufferLevel, totalMemBytes: Long): List<Pair<String, String>> {
        val (fwd, back) = if (level == BufferLevel.Standard) bufferBytes(totalMemBytes) else {
            capBuffer("demuxer-max-bytes", "${level.aheadMib}MiB", totalMemBytes) to capBuffer("demuxer-max-back-bytes", "${level.backMib}MiB", totalMemBytes)
        }
        val wait = if (level == BufferLevel.Standard) "5" else level.pauseWaitSec.toString()
        return listOf(
            "demuxer-max-bytes" to fwd,
            "demuxer-max-back-bytes" to back,
            "cache-pause-wait" to capBuffer("cache-pause-wait", wait, totalMemBytes),
        )
    }

    /**
     * Tampon plafonné selon la mémoire : sur une box de 2 Go, 512 Mio d'avance faisaient tuer l'app. Moins de 3 Go : 48 Mio
     * devant, 16 Mio derrière, reprise à 1,5 s ; moins de 4 Go : 128 / 32 Mio. Valeur inchangée si déjà sous le plafond,
     * illisible ou sans rapport.
     */
    fun capBuffer(name: String, value: String, totalMemBytes: Long): String {
        if (totalMemBytes <= 0 || totalMemBytes >= 4 * GIB) return value
        if (name == "cache-pause-wait") {
            if (totalMemBytes >= LOW_MEM_BYTES) return value
            val secs = value.trim().toDoubleOrNull() ?: return value
            return if (secs > LOW_MEM_PAUSE_WAIT_SECS) LOW_MEM_PAUSE_WAIT_SECS.toString() else value
        }
        val cap = when (name) {
            "demuxer-max-bytes" -> if (totalMemBytes < LOW_MEM_BYTES) 48 * MIB else 128 * MIB
            "demuxer-max-back-bytes" -> if (totalMemBytes < LOW_MEM_BYTES) 16 * MIB else 32 * MIB
            else -> return value
        }
        val bytes = parseBytes(value) ?: return value
        return if (bytes > cap) cap.toString() else value
    }

    /** Tampon réduit sous pression mémoire (`ComponentCallbacks2.TRIM_MEMORY_*`) : (devant, derrière), null si rien à faire. */
    fun trimBufferBytes(level: Int, totalMemBytes: Long): Pair<Long, Long>? {
        val target = when {
            level >= 15 -> (8 * MIB) to (4 * MIB) // RUNNING_CRITICAL et au-delà
            level >= 10 -> (16 * MIB) to (8 * MIB) // RUNNING_LOW
            level >= 5 -> (24 * MIB) to (8 * MIB) // RUNNING_MODERATE
            else -> return null
        }
        if (totalMemBytes <= 0 || totalMemBytes >= 4 * GIB) return target
        val maxFwd = if (totalMemBytes < LOW_MEM_BYTES) 48 * MIB else 128 * MIB
        val maxBack = if (totalMemBytes < LOW_MEM_BYTES) 16 * MIB else 32 * MIB
        return minOf(target.first, maxFwd) to minOf(target.second, maxBack)
    }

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

    /** Plafond de résolution : jamais au-delà du 1080p sous 3 Go (la 4K HEVC 10 bits faisait tuer l'app sur 2 Go). */
    fun maxVideoHeight(displayShortSide: Int, totalMemBytes: Long): Int {
        val lowMem = totalMemBytes in 1 until LOW_MEM_BYTES
        return when {
            displayShortSide <= 0 -> if (lowMem) 1080 else 0
            lowMem -> minOf(displayShortSide, 1080)
            else -> displayShortSide
        }
    }

    // ---------- Chargement ----------

    /** Adresse acceptée par `load` : réseau ou fichier local, jamais une option mpv déguisée. */
    fun isMediaUrl(u: String): Boolean {
        val l = u.lowercase()
        return !u.startsWith("-") && listOf("http://", "https://", "file://", "/", "content://", "rtsp://", "rtmp://", "fd://")
            .any { l.startsWith(it) }
    }

    /** `loadfile` (mpv ≥ 0.38 : index -1 avant les options). Départ en secondes, ignoré s'il est nul ou invalide. */
    fun loadfileArgs(url: String, startSec: Double): Array<String> {
        val start = startSec.takeIf { it.isFinite() && it > 0.0 }
        return if (start == null) arrayOf("loadfile", url, "replace")
        else arrayOf("loadfile", url, "replace", "-1", "start=+${fmt(start)}")
    }

    private fun fmt(d: Double): String = if (d == kotlin.math.floor(d) && d < 1e15) d.toLong().toString() else d.toString()

    /** En-têtes HTTP répartis entre les options de mpv ; CR/LF retirés (pas d'injection d'en-tête). */
    data class Headers(val userAgent: String?, val referrer: String?, val fields: List<String>)

    fun headers(map: Map<String, String>): Headers {
        var ua: String? = null
        var ref: String? = null
        val fields = mutableListOf<String>()
        for ((rawK, rawV) in map) {
            val k = rawK.filter { it != '\r' && it != '\n' && it != ':' }.trim()
            val v = rawV.filter { it != '\r' && it != '\n' }.trim()
            if (k.isEmpty()) continue
            when (k.lowercase()) {
                "user-agent" -> ua = v
                "referer", "referrer" -> ref = v
                else -> fields += "$k: $v"
            }
        }
        return Headers(ua, ref, fields)
    }

    // ---------- Fin de fichier ----------

    /** Codes de raison de `MPV_EVENT_END_FILE`. */
    const val END_EOF = 0
    const val END_STOP = 2
    const val END_QUIT = 3
    const val END_ERROR = 4
    const val END_REDIRECT = 5

    /** Événement à émettre pour une fin de fichier ; null pour un arrêt, un remplacement ou une redirection. */
    fun endFileEvent(reason: Int, error: Int): PlayerEvent? = when (reason) {
        END_EOF -> PlayerEvent.Ended
        END_ERROR -> PlayerEvent.Error(errorMessage(error))
        else -> null
    }

    /** Message (français) d'un code d'erreur de libmpv (`mpv_error`). */
    fun errorMessage(code: Int): String = when (code) {
        -13 -> "Chargement impossible (réseau ou lien invalide)"
        -14 -> "Format audio non pris en charge"
        -15 -> "Sortie audio indisponible"
        -16 -> "Sortie vidéo indisponible"
        -17 -> "Rien à lire dans ce fichier"
        -18 -> "Format inconnu"
        -19 -> "Fichier non pris en charge"
        else -> "Erreur de lecture ($code)"
    }

    // ---------- Capture d'image ----------

    /** Largeur de capture bornée (64..1920), 1280 px au plus sous 3 Go (pic mémoire du Bitmap ; assez pour les petits visages). */
    fun frameMaxWidth(requested: Int, totalMemBytes: Long): Int {
        val bounded = requested.coerceIn(64, FRAME_MAX_WIDTH)
        return if (totalMemBytes in 1 until LOW_MEM_BYTES) minOf(bounded, LOW_MEM_FRAME_MAX_WIDTH) else bounded
    }

    /** `BitmapFactory.Options.inSampleSize` (puissance de 2) pour décoder directement près de la taille voulue. */
    fun sampleSizeFor(srcWidth: Int, srcHeight: Int, targetMaxWidth: Int): Int {
        if (srcWidth <= 0 || srcHeight <= 0 || targetMaxWidth <= 0 || srcWidth <= targetMaxWidth) return 1
        var sample = 1
        while (srcWidth / (sample * 2) >= targetMaxWidth) sample *= 2
        return sample
    }

    /** Réduction à `maxWidth` au plus, jamais agrandie, proportions gardées. */
    fun scaledSize(w: Int, h: Int, maxWidth: Int): Pair<Int, Int> {
        if (w <= 0 || h <= 0) return 0 to 0
        if (w <= maxWidth) return w to h
        val nh = maxOf(1, kotlin.math.round(h.toDouble() * maxWidth / w).toInt())
        return maxWidth to nh
    }
}
