package app.laststream.core.data

import app.laststream.core.api.int
import app.laststream.core.api.long
import app.laststream.core.api.obj
import app.laststream.core.api.objects
import app.laststream.core.api.str
import app.laststream.core.model.faces.CastFace
import app.laststream.core.tmdb.TmdbImages
import kotlinx.serialization.json.JsonObject

/**
 * Casting à comparer (web : player/sessionWho.ts, `wideCast`, `moreImages`) lu dans les réponses TMDB : acteurs et invités
 * de l'épisode, puis casting de toutes les saisons (par nombre d'épisodes) ; autres portraits d'un acteur et images du titre
 * où il est identifié. Seules les personnes avec photo comptent : la reconnaissance compare des visages.
 */
object FaceCast {
    /** Personnes comparées au plus : au-delà, l'analyse s'allonge sans gagner grand-chose. */
    const val MAX_PEOPLE = 40
    /** Autres portraits et images du titre par acteur au plus. */
    const val MORE_PHOTOS = 5
    const val MORE_STILLS = 3

    /** Portrait en taille moyenne (w500) : le visage y est assez net pour une empreinte fiable. */
    fun photoOf(path: String?): String? = TmdbImages.medium(path)

    /** Casting venu de la fiche (vignettes) : portraits ramenés en taille moyenne, comme ceux lus dans TMDB. */
    fun sized(people: List<CastFace>): List<CastFace> = people.map { p -> p.copy(photo = p.photo?.let { TmdbImages.resize(it, "w500") }) }

    private fun person(o: JsonObject, role: String?): CastFace? {
        val id = o.long("id")?.toString() ?: return null
        val photo = photoOf(o.str("profile_path")) ?: return null
        return CastFace(id, o.str("name").orEmpty(), role.orEmpty(), photo)
    }

    /** Acteurs et invités d'un épisode (`tv/{id}/season/{s}/episode/{e}/credits`). */
    fun episode(json: JsonObject?): List<CastFace> =
        (json?.objects("cast").orEmpty() + json?.objects("guest_stars").orEmpty()).mapNotNull { person(it, it.str("character")) }

    /** Casting de toutes les saisons (`tv/{id}/aggregate_credits`), du plus présent au moins présent. */
    fun aggregate(json: JsonObject?): List<CastFace> = json?.objects("cast").orEmpty()
        .sortedByDescending { it.int("total_episode_count") ?: 0 }
        .mapNotNull { person(it, it.objects("roles").firstOrNull()?.str("character")) }

    /** Listes réunies dans l'ordre, sans doublon ni personne sans photo, [MAX_PEOPLE] au plus. */
    fun merge(vararg lists: List<CastFace>): List<CastFace> {
        val seen = HashSet<String>()
        return lists.asList().flatten().filter { it.photo != null && seen.add(it.id) }.take(MAX_PEOPLE)
    }

    /**
     * Autres images d'un acteur : ses portraits les mieux notés (`person/{id}/images`) hors celui déjà connu, et les images
     * du titre lu où il est identifié (`person/{id}/tagged_images`), sans les affiches.
     */
    fun more(person: CastFace, images: JsonObject?, tagged: JsonObject?, type: String, titleId: String): CastFace {
        val photos = images?.objects("profiles").orEmpty()
            .sortedByDescending { it.int("vote_count") ?: 0 }
            .mapNotNull { photoOf(it.str("file_path")) }
            .filter { it != person.photo }
            .take(MORE_PHOTOS)
        val stills = tagged?.objects("results").orEmpty()
            .filter { it.obj("media")?.long("id")?.toString() == titleId && it.str("media_type") == type && it.str("image_type") != "poster" }
            .mapNotNull { TmdbImages.large(it.str("file_path")) }
            .take(MORE_STILLS)
        return person.copy(photos = photos, stills = stills)
    }

    /** Toutes les photos d'un acteur à comparer : son portrait puis les autres, sans doublon. */
    fun photosOf(person: CastFace): List<String> = (listOfNotNull(person.photo) + person.photos).distinct().take(MORE_PHOTOS + 1)
}
