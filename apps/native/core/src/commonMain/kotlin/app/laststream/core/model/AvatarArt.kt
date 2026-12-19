package app.laststream.core.model

/**
 * Illustration d'un avatar (avatar-art.ts, data/avatars.ts du web) : la valeur enregistrée sur un profil ou un ami devient
 * l'adresse d'une image, null quand seule l'initiale sur la couleur du profil s'affiche (repli du web).
 * - `col:<collection>:<personnage>` : vignette WebP servie par le serveur (`/avatars/i/…`) ;
 * - `dicebear:<style>:<graine>` : même dessin que le web (DiceBear 9, styles à licence autorisée, palette de fond de
 *   l'app, figure à 70 %), rendu en PNG par l'API publique et gratuite de DiceBear (le web le génère sur place) ;
 * - `hero:…` : générateur maison du web, pas encore dessiné ici (initiale).
 */
object AvatarArt {
    /** Version de DiceBear du web (package.json : 9.4.3). */
    const val DICEBEAR = "https://api.dicebear.com/9.x/"

    /** `AVATAR_BACKGROUNDS` du web : corail, violet, turquoise, jaune, bleu, rose, vert, ardoise. */
    val BACKGROUNDS = listOf("ff5a36", "7b5bf5", "19c3a6", "f5b700", "3b82f6", "ec4899", "22c55e", "94a3b8")

    /** `AVATAR_SCALE` du web : la figure entière reste visible dans sa tuile. */
    const val SCALE = 70

    /** `AVATAR_STYLES` du web (licences CC0, CC BY, libre) : tout autre style reste une initiale. */
    val STYLES = setOf(
        "lorelei", "notionists", "notionists-neutral", "open-peeps", "personas", "micah", "avataaars", "avataaars-neutral",
        "adventurer", "big-ears", "dylan", "lorelei-neutral", "adventurer-neutral", "big-ears-neutral", "big-smile", "croodles",
        "croodles-neutral", "toon-head", "miniavs", "bottts", "bottts-neutral", "pixel-art", "pixel-art-neutral", "fun-emoji",
        "thumbs", "shapes", "glass", "rings", "identicon",
    )

    private val COL = Regex("^col:([a-z0-9][a-z0-9-]{0,47}):([a-z0-9][a-z0-9-]{0,47})$")
    private val DICE = Regex("^dicebear:([a-z][a-z0-9-]{1,23}):([A-Za-z0-9_-]{1,40})$")

    /** Adresse de l'image de [value] ; [base] : adresse du serveur pour les collections (null : pas de vignette). */
    fun imageUrl(value: String?, base: String?): String? {
        if (value == null) return null
        COL.find(value)?.let { m ->
            val b = base?.trimEnd('/')?.ifEmpty { null } ?: return null
            return b + "/avatars/i/" + m.groupValues[1] + "/" + m.groupValues[2] + ".webp"
        }
        val d = DICE.find(value) ?: return null
        val style = d.groupValues[1].takeIf { it in STYLES } ?: return null
        return DICEBEAR + style + "/png?seed=" + d.groupValues[2] + "&backgroundColor=" + BACKGROUNDS.joinToString(",") +
            "&scale=" + SCALE + "&size=256"
    }
}
