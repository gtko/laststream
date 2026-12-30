package com.laststream.app.display

object DisplayLogic {
    data class Output(val width: Int, val height: Int) {
        val valid: Boolean get() = width > 0 && height > 0
        val shortSide: Int get() = minOf(width, height)
    }

    data class CodecDescriptor(
        val name: String,
        val isEncoder: Boolean,
        val hardwareAccelerated: Boolean,
        val mimeTypes: List<String>,
    )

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

    fun best(vararg candidates: Output?): Output? = candidates.filterNotNull().filter { it.valid }.maxByOrNull { it.shortSide }

    const val LOW_MEMORY_BYTES = 3L * 1024 * 1024 * 1024

    val FULL_HD = Output(1920, 1080)

    fun forMemory(best: Output?, totalMemBytes: Long): Output? =
        if (best != null && totalMemBytes in 1 until LOW_MEMORY_BYTES && best.shortSide > FULL_HD.shortSide) FULL_HD else best

    fun totalMemMbFrom(totalMemBytes: Long): Int =
        if (totalMemBytes <= 0L) 0 else (totalMemBytes / (1024L * 1024L)).coerceAtMost(Int.MAX_VALUE.toLong()).toInt()

    fun isHardwareCodecName(name: String): Boolean {
        val lower = name.trim().lowercase()
        if (lower.isEmpty()) return false
        return SOFTWARE_PREFIXES.none { lower.startsWith(it) }
    }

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
