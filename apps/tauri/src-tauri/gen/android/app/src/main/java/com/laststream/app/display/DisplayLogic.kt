package com.laststream.app.display

/** Logique pure de la détection de l'écran et des capacités matérielles, testée sans appareil. */
object DisplayLogic {
    /** Une sortie vidéo en pixels physiques. */
    data class Output(val width: Int, val height: Int) {
        val valid: Boolean get() = width > 0 && height > 0
        val shortSide: Int get() = minOf(width, height)
    }

    /** Description d'un codec MediaCodec (sans dépendance Android, testable en JUnit). */
    data class CodecDescriptor(
        val name: String,
        val isEncoder: Boolean,
        val hardwareAccelerated: Boolean,
        val mimeTypes: List<String>,
    )

    /** Décodeurs vidéo matériels disponibles sur l'appareil. */
    data class HwCodecs(
        val avc: Boolean = false,
        val hevc: Boolean = false,
        val vp9: Boolean = false,
        val av1: Boolean = false,
        val dolbyVision: Boolean = false,
    )

    const val MIME_AVC = "video/avc"
    const val MIME_HEVC = "video/hevc"
    const val MIME_VP9 = "video/x-vnd.on2.vp9"
    const val MIME_AV1 = "video/av01"
    const val MIME_DOLBY_VISION = "video/dolby-vision"

    private val SOFTWARE_PREFIXES = listOf("omx.google.", "c2.android.", "omx.ffmpeg.", "c2.ffmpeg.", "sw.")

    /**
     * Sortie à retenir parmi celles que le système annonce (mode d'affichage courant d'abord, taille réelle de l'écran ensuite) :
     * la plus fine valable. Une box Android TV peut dessiner l'interface en 1080p tout en sortant en 4K : la WebView n'en voit
     * que le 1080p, le mode d'affichage dit la vérité.
     */
    fun best(vararg candidates: Output?): Output? = candidates.filterNotNull().filter { it.valid }.maxByOrNull { it.shortSide }

    /** Mémoire sous laquelle une box ne tient pas une source 4K (HEVC 10 bits recopié image par image) : 3 Go. */
    const val LOW_MEMORY_BYTES = 3L * 1024 * 1024 * 1024

    /** Plafond 1080p d'une box à petite mémoire (Chromecast Google TV 4K : 2 Go, la lecture 4K la faisait tuer). */
    val FULL_HD = Output(1920, 1080)

    /** Sortie retenue pour le plafond de résolution : jamais au-delà du 1080p sur un appareil de moins de 3 Go. */
    fun forMemory(best: Output?, totalMemBytes: Long): Output? =
        if (best != null && totalMemBytes in 1 until LOW_MEMORY_BYTES && best.shortSide > FULL_HD.shortSide) FULL_HD else best

    /** Mémoire totale en Mio (0 si inconnue ou invalide). */
    fun totalMemMbFrom(totalMemBytes: Long): Int =
        if (totalMemBytes <= 0L) 0 else (totalMemBytes / (1024L * 1024L)).coerceAtMost(Int.MAX_VALUE.toLong()).toInt()

    /** Repli API 24–28 (avant MediaCodecInfo.isHardwareAccelerated) : écarte les décodeurs logiciels connus. */
    fun isHardwareCodecName(name: String): Boolean {
        val lower = name.trim().lowercase()
        if (lower.isEmpty()) return false
        return SOFTWARE_PREFIXES.none { lower.startsWith(it) }
    }

    /** Décodeurs vidéo matériels détectés à partir de MediaCodecList (encodeurs et décodeurs logiciels ignorés). */
    fun hwCodecsFrom(codecs: Iterable<CodecDescriptor>): HwCodecs {
        var avc = false
        var hevc = false
        var vp9 = false
        var av1 = false
        var dolbyVision = false
        for (c in codecs) {
            if (c.isEncoder || !c.hardwareAccelerated) continue
            for (raw in c.mimeTypes) {
                when (raw.lowercase()) {
                    MIME_AVC -> avc = true
                    MIME_HEVC -> hevc = true
                    MIME_VP9 -> vp9 = true
                    MIME_AV1 -> av1 = true
                    MIME_DOLBY_VISION -> dolbyVision = true
                }
            }
        }
        return HwCodecs(avc = avc, hevc = hevc, vp9 = vp9, av1 = av1, dolbyVision = dolbyVision)
    }
}
