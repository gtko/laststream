package app.laststream.core.sources

import app.laststream.core.api.int
import app.laststream.core.api.long
import app.laststream.core.api.obj
import app.laststream.core.api.objects
import app.laststream.core.api.str
import app.laststream.core.api.strings
import app.laststream.core.model.AddonRef
import app.laststream.core.model.AddonTitle
import app.laststream.core.model.AddonVideo
import app.laststream.core.model.MediaType
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive

/**
 * Fiche d'un titre d'extension (ui/addonFiche.ts `modelOf`) : aperçu gardé par la rangée, complété par la route `meta`
 * (`{base}/meta/{type}/{id}.json`). Fonctions pures ; les champs sont nettoyés (images http(s) seulement).
 */
object AddonFiches {
    private val YEAR = Regex("\\d{4}")
    private val HTTP = Regex("^https?://", RegexOption.IGNORE_CASE)

    /** Route `meta` de l'extension pour ce titre. */
    fun metaUrl(ref: AddonRef): String = "${ref.base}/meta/${AddonManifests.enc(ref.type)}/${AddonManifests.enc(ref.id)}.json"

    /** Route `stream` de l'extension pour une vidéo de ce titre (identifiant d'épisode pour une série). */
    fun streamUrl(ref: AddonRef, videoId: String): String = "${ref.base}/stream/${AddonManifests.enc(ref.type)}/${AddonManifests.enc(videoId)}.json"

    /** Aperçu (fiche de catalogue) mis en forme de fiche, sans épisodes. */
    fun fromPreview(ref: AddonRef, meta: AddonMeta): AddonTitle = AddonTitle(
        ref = ref, name = meta.name, mediaType = meta.type, poster = meta.poster, background = meta.background ?: meta.poster,
        year = meta.year, description = meta.description,
    )

    /**
     * Fiche lue dans `{meta: {...}}`, complétée par [preview] pour les champs absents ; null sans nom (ni dans la fiche ni
     * dans l'aperçu).
     */
    fun parse(raw: JsonObject?, ref: AddonRef, preview: AddonTitle?): AddonTitle? {
        val m = raw?.obj("meta") ?: return preview
        val name = m.str("name")?.trim()?.ifEmpty { null } ?: preview?.name ?: return null
        val poster = image(m.str("poster")) ?: preview?.poster
        return AddonTitle(
            ref = ref,
            name = name,
            mediaType = AddonMetas.typeOf(m.str("type") ?: ref.type) ?: preview?.mediaType ?: MediaType.Movie,
            poster = poster,
            background = image(m.str("background")) ?: preview?.background ?: poster,
            year = yearOf(m) ?: preview?.year,
            description = m.str("description")?.trim()?.ifEmpty { null } ?: preview?.description,
            genres = (m.strings("genres").ifEmpty { m.strings("genre") }).map { it.trim() }.filter { it.isNotEmpty() }.distinct(),
            runtime = runtimeOf(m["runtime"]),
            videos = m.objects("videos").mapNotNull(::videoOf).distinctBy { it.id },
        )
    }

    private fun yearOf(m: JsonObject): Int? =
        (m.str("releaseInfo") ?: m.long("year")?.toString() ?: m.str("year"))?.let { YEAR.find(it)?.value?.toInt() }

    /** Durée : nombre de minutes (`95` → « 95 min ») ou texte déjà mis en forme. */
    fun runtimeOf(v: Any?): String? {
        val p = v as? JsonPrimitive ?: return null
        val n = p.content.toLongOrNull()
        return when {
            !p.isString && n != null && n > 0 -> "$n min"
            p.isString -> p.content.trim().ifEmpty { null }
            else -> null
        }
    }

    private fun videoOf(v: JsonObject): AddonVideo? {
        val id = v.str("id")?.trim()?.ifEmpty { null } ?: return null
        val episode = v.int("episode") ?: v.int("number")
        val title = (v.str("title") ?: v.str("name"))?.trim().orEmpty()
        return AddonVideo(id, title, v.int("season"), episode, (v.str("overview") ?: v.str("description"))?.trim()?.ifEmpty { null })
    }

    private fun image(v: String?): String? = v?.trim()?.takeIf { HTTP.containsMatchIn(it) }
}
