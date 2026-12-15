package app.laststream.core.tmdb

import app.laststream.core.api.objects
import app.laststream.core.api.obj
import app.laststream.core.api.str
import kotlinx.serialization.json.JsonObject

/**
 * Langue et pays du profil pour les textes TMDB : `lang` (fr), `country` de la variante (FR, CA), `region` des
 * disponibilités et classifications (FR, BE, CH, CA, LU), et réglage « titres originaux ».
 */
data class LocaleContext(
    val lang: String = "fr",
    val country: String = "FR",
    val region: String = "FR",
    val preferOriginal: Boolean = false,
) {
    /** Étiquette `language` de TMDB (fr-FR). */
    val tag: String get() = "$lang-$country"
}

/**
 * Titre et logo dans la langue du profil (port de apps/web/src/data/titles.ts) : traduction TMDB propre au pays (fr-FR et
 * non le titre québécois), sinon titre original s'il s'écrit en alphabet latin. Le logo montre le même titre que le texte.
 */
object Titles {
    private val LATIN_LANGS = setOf(
        "en", "fr", "es", "it", "de", "pt", "nl", "sv", "da", "no", "nb", "nn", "fi", "is", "pl", "cs", "sk", "sl", "hr", "bs",
        "ro", "hu", "tr", "id", "ms", "tl", "ca", "eu", "gl", "et", "lv", "lt", "ga", "cy", "af", "sq", "vi", "mt", "lb",
    )

    /** Langues demandées à TMDB pour les logos : traduites, sans texte, et langues d'origine courantes. */
    const val IMAGE_LANGS = "fr,en,null,es,it,de,pt,nl,sv,da,no,pl"

    fun isLatin(lang: String?): Boolean = lang != null && lang in LATIN_LANGS

    private fun original(raw: JsonObject): String = raw.str("original_title") ?: raw.str("original_name") ?: ""

    /** Titre traduit rendu par TMDB (langue de la requête), à défaut l'original. */
    fun translated(raw: JsonObject): String =
        raw.str("title") ?: raw.str("name") ?: raw.str("original_title") ?: raw.str("original_name") ?: ""

    /**
     * Titre affiché. Sans `translations` : le titre rendu par TMDB. Avec : la traduction du pays du profil, sinon le titre
     * original quand il s'écrit en alphabet latin.
     */
    fun display(raw: JsonObject, ctx: LocaleContext): String {
        val orig = original(raw)
        val origLang = raw.str("original_language")
        if (orig.isNotEmpty() && (origLang == ctx.lang || (ctx.preferOriginal && isLatin(origLang)))) return orig
        val list = raw.obj("translations")?.objects("translations") ?: return translated(raw)
        val local = list.firstOrNull { it.str("iso_639_1") == ctx.lang && it.str("iso_3166_1") == ctx.country }
            ?.obj("data")?.let { (it.str("title") ?: it.str("name"))?.trim() }
        if (!local.isNullOrEmpty()) return local
        return if (orig.isNotEmpty() && isLatin(origLang)) orig else translated(raw)
    }

    /** Vrai si le titre affiché est le titre original (logo de la langue d'origine). */
    fun showsOriginal(raw: JsonObject, shown: String): Boolean = original(raw).let { it.isNotEmpty() && it == shown }

    /**
     * Rang d'un logo, plus petit = préféré ; null = écarté (il montrerait un autre titre que celui affiché).
     * Titre original : langue d'origine puis sans langue. Titre traduit : langue du profil seulement.
     */
    fun logoRank(logoLang: String?, origLang: String?, original: Boolean, lang: String): Int? =
        if (original) {
            when {
                logoLang != null && logoLang == origLang -> 0
                logoLang == null -> 1
                else -> null
            }
        } else if (logoLang == lang) 0 else null
}
