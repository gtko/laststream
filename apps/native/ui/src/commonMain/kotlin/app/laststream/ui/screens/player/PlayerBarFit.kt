package app.laststream.ui.screens.player

/** Bouton de la barre qui peut perdre son libellé : [icon] et [full] sont ses largeurs sans et avec libellé. */
internal data class BarLabel(val icon: Int, val full: Int)

/**
 * Libellés de la barre du lecteur selon la place. Sur une TV de 1280 dp, une série affiche dix boutons : tous les
 * libellés n'y tiennent pas, et le dernier bouton se retrouvait écrasé à quelques pixels.
 */
internal object PlayerBarFit {
    /** Largeur de la barre sans aucun libellé : [fixed] est celle des boutons ronds, tous espacés de [gap]. */
    fun iconsWidth(fixed: List<Int>, labels: List<BarLabel>, gap: Int): Int {
        val count = fixed.size + labels.size
        return fixed.sum() + labels.sumOf { it.icon } + gap * (count - 1).coerceAtLeast(0)
    }

    /** Pour chaque bouton de [labels], du plus utile au moins utile : vrai s'il garde son libellé dans [available]. */
    fun shown(available: Int, fixed: List<Int>, labels: List<BarLabel>, gap: Int): List<Boolean> {
        var left = available - iconsWidth(fixed, labels, gap)
        return labels.map { l ->
            val extra = l.full - l.icon
            (extra <= left).also { if (it) left -= extra }
        }
    }
}
