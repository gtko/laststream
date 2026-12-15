package app.laststream.player.mpv

/**
 * Polices des sous-titres (libass) sans fontconfig.
 *
 * libmpv 1.1.0 embarque fontconfig : au premier sous-titre, fontconfig parcourait toutes les polices du système (et tentait
 * d'écrire son cache) : 4 à 5 s de gel au démarrage sur la box 2 Go. On coupe le fournisseur de polices
 * (`sub-font-provider=none`) et on donne à libass un petit dossier (`sub-fonts-dir`) de liens vers quelques polices du
 * système, choisies ici. libass charge en mémoire tout le dossier : il reste petit (budget [BUDGET_BYTES]). Les polices
 * jointes aux MKV (sous-titres ASS stylés) restent utilisées (`embeddedfonts=yes`). Fonctions pures, testées (SubFontsTest).
 */
internal object SubFonts {
    /** Mémoire que libass peut consacrer aux polices du dossier. */
    const val BUDGET_BYTES = 12L * 1024 * 1024

    /** Polices système d'Android à prendre, par ordre de préférence, avec leur nom de famille. */
    val CANDIDATES: List<Pair<String, String>> = listOf(
        "Roboto-Regular.ttf" to "Roboto",
        "Roboto-Bold.ttf" to "Roboto",
        "RobotoStatic-Regular.ttf" to "Roboto",
        "NotoSans-Regular.ttf" to "Noto Sans",
        "NotoSans-Bold.ttf" to "Noto Sans",
        "DroidSans.ttf" to "Droid Sans",
        "DroidSans-Bold.ttf" to "Droid Sans",
        // Écritures non latines les plus fréquentes dans les sous-titres d'un catalogue français.
        "NotoNaskhArabic-Regular.ttf" to "Noto Naskh Arabic",
        "NotoSansHebrew-Regular.ttf" to "Noto Sans Hebrew",
    )

    /** Fichier de police disponible : nom et taille en octets. */
    data class Font(val name: String, val size: Long)

    /** Polices retenues et famille par défaut (`sub-font`), vers laquelle libass se replie (Arial demandé par un ASS…). */
    data class Selection(val dir: String, val files: List<String>, val family: String) {
        fun options(): List<Pair<String, String>> = listOf(
            "sub-font-provider" to "none",
            "sub-fonts-dir" to dir,
            "sub-font" to family,
            "osd-font" to family,
        )
    }

    /** Polices à lier, dans l'ordre de [CANDIDATES], sous le budget ; null si aucune police connue n'est présente. */
    fun select(dir: String, available: List<Font>, budget: Long = BUDGET_BYTES): Selection? {
        val byName = available.associateBy { it.name }
        var used = 0L
        val files = mutableListOf<String>()
        var family: String? = null
        for ((name, fam) in CANDIDATES) {
            val f = byName[name] ?: continue
            if (f.size <= 0 || used + f.size > budget) continue
            used += f.size
            files += name
            if (family == null) family = fam
        }
        return family?.let { Selection(dir, files, it) }
    }
}
