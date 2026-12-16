package app.laststream.ui.screens.player

import app.laststream.core.model.PlayRequest
import app.laststream.core.model.StreamSource
import kotlin.math.roundToInt

/** Ordre de la liste des sources : recommandé (classement du serveur), qualité, taille. */
enum class SourceSort { Recommended, Quality, Size }

/**
 * Choix de la source, comme le web : « Lecture » lance directement la meilleure source ; la liste des sources permet d'en
 * choisir une autre ; en cas d'erreur on passe à la suivante. Fonctions pures, testées.
 */
object SourceChoice {
    private val HEIGHT = Regex("""(?i)\b(2160|1440|1080|720|576|480|360)p?\b""")
    private val UHD = Regex("""(?i)\b(4k|uhd)\b""")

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

    /** Débit moyen « 12 Mb/s » d'après la taille et la durée, null s'il manque l'une des deux. */
    fun bitrateLabel(bytes: Long?, durationSec: Double?): String? {
        if (bytes == null || bytes <= 0 || durationSec == null || durationSec <= 0) return null
        val mbps = bytes * 8 / durationSec / 1_000_000
        return (if (mbps < 10) ((mbps * 10).roundToInt() / 10.0).toString() else mbps.roundToInt().toString()) + " Mb/s"
    }

    /** Hauteurs distinctes présentes dans [sources], de la plus haute à la plus basse (puces de qualité). */
    fun heights(sources: List<StreamSource>): List<Int> = sources.map(::heightOf).filter { it > 0 }.distinct().sortedDescending()

    /** Sources visibles : filtre de qualité (hauteur) et de langue (« FR », « EN », « MULTI »), puis tri ; null = pas de filtre. */
    fun view(ranked: List<StreamSource>, quality: Int?, lang: String?, sort: SourceSort): List<StreamSource> {
        val kept = ranked.filter { (quality == null || heightOf(it) == quality) && (lang == null || lang in audioLangs(it)) }
        return when (sort) {
            SourceSort.Recommended -> kept
            SourceSort.Quality -> kept.sortedByDescending(::heightOf)
            SourceSort.Size -> kept.sortedByDescending { it.sizeBytes ?: -1L }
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
     * d'abord. Ensuite on évite le décodage logiciel connu, puis on suit le score du serveur.
     * Les métadonnées sont lues une seule fois par source, en dehors du comparateur. Tri stable.
     */
    fun rank(sources: List<StreamSource>, maxVideoHeight: Int = 0, decoders: Set<String> = emptySet()): List<StreamSource> {
        if (maxVideoHeight <= 0 && decoders.isEmpty()) return sources.sortedByDescending { it.score }
        return sources.map { s ->
            val fits = maxVideoHeight <= 0 || heightOf(s) <= maxVideoHeight
            val software = decoders.isNotEmpty() && when (codecTag(s)) {
                "AV1" -> "av1" !in decoders
                "HEVC" -> "hevc" !in decoders
                "H.264" -> "avc" !in decoders
                else -> false
            }
            Ranked(s, fits, software)
        }.sortedWith(compareByDescending<Ranked> { it.fits }.thenBy { it.software }.thenByDescending { it.source.score })
            .map { it.source }
    }

    private data class Ranked(val source: StreamSource, val fits: Boolean, val software: Boolean)

    /** Zéro indique une limite inconnue. La préférence ne peut pas relever la limite du décodeur matériel. */
    fun effectiveMaxHeight(preference: String, hardware: Int): Int {
        val user = preference.removeSuffix("p").toIntOrNull()?.takeIf { it > 0 }
        if (hardware <= 0) return user ?: 0
        return minOf(hardware, user ?: hardware)
    }

    /** Meilleure source, null s'il n'y en a aucune. */
    fun best(sources: List<StreamSource>, maxVideoHeight: Int = 0): StreamSource? = rank(sources, maxVideoHeight).firstOrNull()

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
