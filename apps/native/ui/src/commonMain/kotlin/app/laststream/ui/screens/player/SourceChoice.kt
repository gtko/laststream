package app.laststream.ui.screens.player

import app.laststream.core.model.PlayRequest
import app.laststream.core.model.StreamSource
import kotlin.math.roundToInt

/**
 * Choix de la source, comme le web : « Lecture » lance directement la meilleure source ; la liste des sources permet d'en
 * choisir une autre ; en cas d'erreur on passe à la suivante. Fonctions pures, testées.
 */
object SourceChoice {
    private val HEIGHT = Regex("""(?i)\b(2160|1440|1080|720|576|480|360)p?\b""")
    private val UHD = Regex("""(?i)\b(4k|uhd)\b""")

    /** Hauteur vidéo annoncée (qualité, sinon libellé ou nom de fichier), 0 si inconnue. */
    fun heightOf(s: StreamSource): Int {
        for (text in listOfNotNull(s.quality, s.label, s.filename)) {
            if (UHD.containsMatchIn(text)) return 2160
            HEIGHT.find(text)?.let { return it.groupValues[1].toInt() }
        }
        return 0
    }

    /**
     * Sources dans l'ordre d'essai : celles qui tiennent dans le plafond de résolution ([maxVideoHeight], 0 = aucun)
     * d'abord ; parmi elles, les sources équilibrées ([SourceBalance] : ni REMUX ni ISO, débit sous le plafond) avant les
     * lourdes ; puis par score du serveur décroissant ; à égalité, l'ordre du serveur est gardé.
     */
    fun rank(sources: List<StreamSource>, maxVideoHeight: Int = 0): List<StreamSource> = rank(sources, SourceBudget(maxHeight = maxVideoHeight))

    /** Classement avec toutes les contraintes du choix automatique ([SourceBudget]). */
    fun rank(sources: List<StreamSource>, budget: SourceBudget): List<StreamSource> {
        val fits = { s: StreamSource -> budget.maxHeight <= 0 || heightOf(s) <= budget.maxHeight }
        val light = { s: StreamSource -> SourceBalance.isBalanced(s, budget.minutes, budget.maxKbps) }
        return sources.withIndex()
            .sortedWith(
                compareByDescending<IndexedValue<StreamSource>> { fits(it.value) }
                    .thenByDescending { light(it.value) }
                    .thenByDescending { it.value.score }
                    .thenBy { it.index },
            )
            .map { it.value }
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
