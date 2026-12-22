package app.laststream.ui.screens.player

import app.laststream.core.model.PlayRequest
import app.laststream.core.model.StreamSource
import kotlin.math.roundToInt

/** Ordre de la liste des sources : recommandé (classement du serveur), qualité, taille, débit. */
enum class SourceSort { Recommended, Quality, Size, Bitrate }

/** Ce qui départage les sources pour cette lecture : débit utilisable et langue audio imposée ; null : pas de préférence. */
data class SourceWish(val maxKbps: Double? = null, val language: String? = null, val assumedDurationSec: Double? = null)

/**
 * Choix de la source, comme le web : « Lecture » lance directement la meilleure source ; la liste des sources permet d'en
 * choisir une autre ; en cas d'erreur on passe à la suivante. Fonctions pures, testées.
 */
object SourceChoice {
    /** Débit plafond d'un flux 4K léger (20 Mb/s, comme `HEAVY_REMUX_KBPS` du web). */
    const val LIGHTWEIGHT_4K_MAX_KBPS = 20_000.0
    /** Taille plafond quand la durée est inconnue (20 Go). */
    const val LIGHTWEIGHT_4K_MAX_BYTES = 20_000_000_000L

    private val HEIGHT = Regex("""(?i)\b(2160|1440|1080|720|576|480|360)p?\b""")
    private val UHD = Regex("""(?i)\b(4k|uhd)\b""")
    private val REMUX = Regex("""(?i)\b(bd)?remux\b""")

    private val HDR10P = Regex("""(?i)hdr10\+|hdr10plus""")
    private val HDR = Regex("""(?i)\bhdr(10)?\b""")
    private val DOVI = Regex("""(?i)\b(dv|dovi|dolby[ .]?vision)\b""")
    private val AV1 = Regex("""(?i)\bav1\b""")
    private val HEVC = Regex("""(?i)\b(hevc|x265|h\.?265)\b""")
    private val AVC = Regex("""(?i)\b(x264|h\.?264|avc)\b""")
    private val LANG_MULTI = Regex("""(?i)\bmulti\b""")
    private val LANG_FR = Regex("""(?i)\b(vff|vfq|vfi|vf|truefrench|french|fr)\b""")
    private val LANG_EN = Regex("""(?i)\b(vo|eng|english|en)\b""")

    /** Texte où chercher les caractéristiques : libellé, nom de fichier, qualité. */
    private fun textOf(s: StreamSource) = listOfNotNull(s.label, s.filename, s.quality).joinToString(" ")

    /** HDR de la release : « DV », « HDR10+ » ou « HDR », null en SDR. */
    fun hdrTag(s: StreamSource): String? {
        val t = textOf(s)
        return when {
            DOVI.containsMatchIn(t) -> "DV"
            HDR10P.containsMatchIn(t) -> "HDR10+"
            HDR.containsMatchIn(t) -> "HDR"
            else -> null
        }
    }

    /** Codec vidéo annoncé : « AV1 », « HEVC » ou « H.264 », null si inconnu. */
    fun codecTag(s: StreamSource): String? {
        val t = textOf(s)
        return when {
            AV1.containsMatchIn(t) -> "AV1"
            HEVC.containsMatchIn(t) -> "HEVC"
            AVC.containsMatchIn(t) -> "H.264"
            else -> null
        }
    }

    /** Langues audio annoncées (« FR », « EN », « MULTI ») d'après le nom de la release et la langue du serveur. */
    fun audioLangs(s: StreamSource): List<String> {
        val t = textOf(s)
        val out = linkedSetOf<String>()
        if (LANG_MULTI.containsMatchIn(t)) out += "MULTI"
        if (LANG_FR.containsMatchIn(t)) out += "FR"
        if (LANG_EN.containsMatchIn(t)) out += "EN"
        s.language?.takeIf { it.isNotBlank() }?.uppercase()?.let { out += it }
        return out.toList()
    }

    /** Débit moyen en kb/s d'après la taille et la durée, null s'il manque l'une des deux. */
    fun bitrateKbps(bytes: Long?, durationSec: Double?): Double? {
        if (bytes == null || bytes <= 0 || durationSec == null || durationSec <= 0) return null
        return bytes * 8.0 / durationSec / 1_000.0
    }

    /** Débit moyen « 12 Mb/s » d'après la taille et la durée, null s'il manque l'une des deux. */
    fun bitrateLabel(bytes: Long?, durationSec: Double?): String? {
        val kbps = bitrateKbps(bytes, durationSec) ?: return null
        val mbps = kbps / 1_000.0
        return (if (mbps < 10) ((mbps * 10).roundToInt() / 10.0).toString() else mbps.roundToInt().toString()) + " Mb/s"
    }

    /** Copie intégrale Blu-ray (REMUX / BDREMUX) détectée dans le libellé ou le nom de fichier. */
    fun isRemux(s: StreamSource): Boolean = REMUX.containsMatchIn(textOf(s))

    /**
     * Flux lourd : REMUX (sauf si un débit léger ≤ 20 Mb/s est connu) ou fichier surdimensionné (> 20 Mb/s, ou > 20 Go
     * sans durée connue). Déclassé derrière les flux légers compatibles décodeur matériel.
     */
    fun isHeavy(s: StreamSource, durationSec: Double? = null): Boolean {
        val kbps = bitrateKbps(s.sizeBytes, durationSec)
        if (isRemux(s)) return kbps == null || kbps > LIGHTWEIGHT_4K_MAX_KBPS
        if (kbps != null) return kbps > LIGHTWEIGHT_4K_MAX_KBPS
        return (s.sizeBytes ?: 0L) > LIGHTWEIGHT_4K_MAX_BYTES
    }

    /** Flux 4K / 2160p léger : non REMUX et débit/taille raisonnable (≤ 20 Mb/s ou ≤ 20 Go). */
    fun isLightweight4k(s: StreamSource, durationSec: Double? = null): Boolean =
        heightOf(s) == 2160 && !isRemux(s) && !isHeavy(s, durationSec)

    /** Pastilles techniques courtes : résolution, HDR, codec, REMUX, débit moyen. */
    fun tags(s: StreamSource, durationSec: Double? = null): List<String> = listOfNotNull(
        qualityTag(s),
        hdrTag(s),
        codecTag(s),
        "REMUX".takeIf { isRemux(s) },
        bitrateLabel(s.sizeBytes, durationSec),
    )

    /** Hauteurs distinctes présentes dans [sources], de la plus haute à la plus basse (puces de qualité). */
    fun heights(sources: List<StreamSource>): List<Int> = sources.map(::heightOf).filter { it > 0 }.distinct().sortedDescending()

    /** Sources visibles : filtre de qualité (hauteur) et de langue (« FR », « EN », « MULTI »), puis tri ; null = pas de filtre. */
    fun view(ranked: List<StreamSource>, quality: Int?, lang: String?, sort: SourceSort): List<StreamSource> {
        val kept = ranked.filter { (quality == null || heightOf(it) == quality) && (lang == null || lang in audioLangs(it)) }
        return when (sort) {
            SourceSort.Recommended -> kept
            SourceSort.Quality -> kept.sortedByDescending(::heightOf)
            SourceSort.Size -> kept.sortedByDescending { it.sizeBytes ?: -1L }
            SourceSort.Bitrate -> kept.sortedByDescending { it.sizeBytes ?: -1L }
        }
    }

    /** Hauteur vidéo annoncée (qualité, sinon libellé ou nom de fichier), 0 si inconnue. */
    fun heightOf(s: StreamSource): Int {
        for (text in listOfNotNull(s.quality, s.label, s.filename)) {
            if (UHD.containsMatchIn(text)) return 2160
            HEIGHT.find(text)?.let { return it.groupValues[1].toInt() }
        }
        return 0
    }

    /**
     * Sources dans l'ordre d'essai : celles qui tiennent dans le plafond de l'appareil ([maxVideoHeight], 0 = aucun)
     * d'abord. Ensuite on évite le décodage logiciel connu, puis on déclasse les REMUX / fichiers surdimensionnés au
     * profit des flux 4K légers, enfin on suit le score du serveur.
     * Les métadonnées sont lues une seule fois par source, en dehors du comparateur. Tri stable.
     */
    fun rank(
        sources: List<StreamSource>,
        maxVideoHeight: Int = 0,
        decoders: Set<String> = emptySet(),
        durationSec: Double? = null,
        wish: SourceWish = SourceWish(),
    ): List<StreamSource> = sources.map { s ->
        val fits = maxVideoHeight <= 0 || heightOf(s) <= maxVideoHeight
        val software = decoders.isNotEmpty() && when (codecTag(s)) {
            "AV1" -> "av1" !in decoders
            "HEVC" -> "hevc" !in decoders
            "H.264" -> "avc" !in decoders
            else -> false
        }
        val kbps = bitrateKbps(s.sizeBytes, durationSec ?: wish.assumedDurationSec)
        Ranked(s, fits, software, isHeavy(s, durationSec), tooFast = kbps != null && kbps > (wish.maxKbps ?: Double.MAX_VALUE), speech = speechRank(s, wish.language))
    }.sortedWith(
        compareByDescending<Ranked> { it.fits }
            .thenBy { it.tooFast }
            .thenBy { it.speech }
            .thenBy { it.software }
            .thenBy { it.heavy }
            .thenByDescending { it.source.score },
    ).map { it.source }

    private data class Ranked(val source: StreamSource, val fits: Boolean, val software: Boolean, val heavy: Boolean, val tooFast: Boolean, val speech: Int)

    /** 0 : la source annonce cette langue (ou plusieurs) ; 1 : rien d'annoncé ; 2 : seulement d'autres langues. */
    private fun speechRank(s: StreamSource, language: String?): Int {
        if (language == null) return 0
        val langs = audioLangs(s)
        return when {
            langs.isEmpty() -> 1
            "MULTI" in langs || LangPolicy.normalize(language).uppercase() in langs -> 0
            else -> 2
        }
    }

    /** Débit utilisable d'après « Débit de ma connexion » (Mb/s), avec 20 % de marge ; null en automatique. */
    fun usableKbps(setting: String): Double? = setting.toIntOrNull()?.takeIf { it > 0 }?.let { it * 1_000 * BANDWIDTH_HEADROOM }

    private const val BANDWIDTH_HEADROOM = 0.8

    /** Zéro indique une limite inconnue. La préférence ne peut pas relever la limite du décodeur matériel. */
    fun effectiveMaxHeight(preference: String, hardware: Int): Int {
        val user = preference.removeSuffix("p").toIntOrNull()?.takeIf { it > 0 }
        if (hardware <= 0) return user ?: 0
        return minOf(hardware, user ?: hardware)
    }

    /** Source recommandée : meilleure source légère compatible matériel selon [rank], null s'il n'y en a aucune. */
    fun recommended(
        sources: List<StreamSource>,
        maxVideoHeight: Int = 0,
        decoders: Set<String> = emptySet(),
        durationSec: Double? = null,
    ): StreamSource? = rank(sources, maxVideoHeight, decoders, durationSec).firstOrNull()

    /** Meilleure source, null s'il n'y en a aucune. */
    fun best(sources: List<StreamSource>, maxVideoHeight: Int = 0): StreamSource? = recommended(sources, maxVideoHeight)

    /** Source à essayer après un échec de [failedIds] : la première du classement qui n'a pas encore échoué. */
    fun nextAfter(ranked: List<StreamSource>, failedIds: Set<String>): StreamSource? = ranked.firstOrNull { it.id !in failedIds }

    /** Taille lisible : « 2,4 Go », « 850 Mo » (français) ou « 2.4 GB ». */
    fun sizeLabel(bytes: Long?, french: Boolean = true): String? {
        if (bytes == null || bytes <= 0) return null
        val gb = bytes / 1_000_000_000.0
        return if (gb >= 1) {
            val v = (gb * 10).roundToInt() / 10.0
            val txt = if (v % 1.0 == 0.0) v.toInt().toString() else v.toString()
            (if (french) txt.replace('.', ',') else txt) + if (french) " Go" else " GB"
        } else {
            (bytes / 1_000_000).toString() + if (french) " Mo" else " MB"
        }
    }

    /** Qualité courte affichée en pastille : « 4K », « 1080p », sinon la qualité brute. */
    fun qualityTag(s: StreamSource): String? = when (val h = heightOf(s)) {
        2160 -> "4K"
        0 -> s.quality
        else -> "${h}p"
    }
}

/**
 * Passage de la fiche au lecteur : sources déjà trouvées et source choisie dans la liste (le contrat `PlayRequest` ne
 * porte pas de source). Lu une fois par le lecteur pour la même demande.
 */
object SourceHandoff {
    private var request: PlayRequest? = null
    private var sources: List<StreamSource> = emptyList()
    private var chosenId: String? = null

    fun put(request: PlayRequest, sources: List<StreamSource>, chosenId: String?) {
        this.request = request
        this.sources = sources
        this.chosenId = chosenId
    }

    /** Sources et source choisie pour cette demande (même titre, saison, épisode), puis oubliées. */
    fun take(request: PlayRequest): Pair<List<StreamSource>, String?>? {
        val r = this.request ?: return null
        if (r.title.id != request.title.id || r.season != request.season || r.episode != request.episode) return null
        val out = sources to chosenId
        this.request = null
        sources = emptyList()
        chosenId = null
        return out
    }
}
